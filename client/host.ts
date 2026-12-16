import { parsePalette, POSTER, type Palette } from "../shared/palette.ts";
import { parseSessionTitle, type SessionTitle, type StubIdentity } from "../shared/protocol.ts";
import { MAX_AHEAD_MS, startLabel, type Instant } from "../shared/schedule.ts";
import { el, mount } from "./dom.ts";
import { Heading, topBar } from "./heading.ts";
import { hostLink, saveHostKey } from "./hostKey.ts";
import { loadIdentity, signIn } from "./identity.ts";
import { fetchStatus, startSession, type LiveSession } from "./session.ts";
import { applyTheme, palettePicker } from "./theme.ts";
import { Tiles } from "./tiles.ts";

const HOSTING_KEY = "cuppa.hosting";
const PALETTE_KEY = "cuppa.palette";

const savedPalette = (): Palette => {
  try {
    const parsed = parsePalette(JSON.parse(sessionStorage.getItem(PALETTE_KEY) ?? "null"));
    return parsed.ok ? parsed.value : POSTER;
  } catch {
    return POSTER;
  }
};

export const showHost = (root: HTMLElement): void => {
  const hosting = sessionStorage.getItem(HOSTING_KEY);
  const identity = loadIdentity();
  if (hosting && identity) void resume(root, hosting, identity);
  else showGoLive(root);
};

type Plan = { title: SessionTitle; hostName: string; palette: Palette; startsAt: Instant };

/** A `/s/<id>` page opened by whoever holds the session's host key. */
export const showHostSession = async (
  root: HTMLElement,
  sessionId: string,
  hostKey: string,
  otherwise: () => void,
): Promise<void> => {
  const status = await fetchStatus(sessionId).catch(() => null);
  const identity = loadIdentity();
  if (status?.phase === "live" && identity && sessionStorage.getItem(HOSTING_KEY) === sessionId)
    return resume(root, sessionId, identity, hostKey);
  const { title, hostName, palette, startsAt } = status ?? {};
  if ((status?.phase === "scheduled" || status?.phase === "missed") && title && hostName && palette && startsAt)
    return showPreLive(root, sessionId, hostKey, { title, hostName, palette, startsAt });
  otherwise();
};

const resume = async (
  root: HTMLElement,
  sessionId: string,
  identity: StubIdentity,
  hostKey: string | null = null,
): Promise<void> => {
  const status = await fetchStatus(sessionId).catch(() => null);
  if (status?.phase !== "live" || !status.title) {
    sessionStorage.removeItem(HOSTING_KEY);
    return showGoLive(root);
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    await goLiveWith(root, sessionId, identity, status.title, status.palette ?? savedPalette(), stream, hostKey);
  } catch (cause) {
    sessionStorage.removeItem(HOSTING_KEY);
    showGoLive(root, describeMediaError(cause));
  }
};

const showGoLive = (root: HTMLElement, problem = ""): void => {
  const title = el("input", { "data-testid": "title-input", placeholder: "Sunday deep work", maxlength: "60" });
  const name = el("input", { "data-testid": "name-input", placeholder: "Your name", maxlength: "40" });
  name.value = loadIdentity()?.name ?? "";
  const error = el("p", { class: "error", "data-testid": "error" }, problem);
  const goLive = el("button", { class: "primary", "data-testid": "go-live" }, "Go live");
  const startsAt = el("input", { type: "datetime-local", "data-testid": "starts-at-input" });
  const when = el("label", { hidden: "" }, "When does it start?", startsAt);
  const now = el("button", { type: "button", "aria-pressed": "true", "data-testid": "mode-now" }, "Go live now");
  const later = el("button", { type: "button", "aria-pressed": "false", "data-testid": "mode-schedule" }, "Schedule for later");
  let scheduling = false;
  const setMode = (next: boolean) => {
    scheduling = next;
    now.setAttribute("aria-pressed", String(!next));
    later.setAttribute("aria-pressed", String(next));
    when.hidden = !next;
    goLive.textContent = next ? "Schedule" : "Go live";
    startsAt.min = toLocalInput(Date.now());
    startsAt.max = toLocalInput(Date.now() + MAX_AHEAD_MS);
    error.textContent = "";
  };
  startsAt.addEventListener("input", () => (error.textContent = ""));
  now.addEventListener("click", () => setMode(false));
  later.addEventListener("click", () => setMode(true));
  let palette: Palette | null = POSTER;
  const picker = palettePicker((chosen) => {
    palette = chosen;
    goLive.disabled = !chosen;
  });

  goLive.addEventListener("click", async () => {
    const sessionTitle = parseSessionTitle(title.value);
    if (!sessionTitle) {
      error.textContent = "Name your session to go live.";
      return;
    }
    if (!palette) return;
    const chosen = palette;
    const identity = signIn(name.value);
    if (!identity) {
      error.textContent = "Enter a name to go live.";
      return;
    }
    if (scheduling) {
      const at = new Date(startsAt.value).getTime();
      if (!(at > Date.now())) {
        error.textContent = "Pick a start time in the future.";
        return;
      }
      goLive.disabled = true;
      error.textContent = "";
      const problem = await schedule(root, { title: sessionTitle, hostName: identity.name, palette: chosen, startsAt: at as Instant });
      goLive.disabled = false;
      error.textContent = problem;
      return;
    }
    goLive.disabled = true;
    error.textContent = "";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      const sessionId = crypto.randomUUID();
      await goLiveWith(root, sessionId, identity, sessionTitle, chosen, stream);
    } catch (cause) {
      goLive.disabled = false;
      error.textContent = describeMediaError(cause);
    }
  });

  mount(
    root,
    el("h1", {}, "Cuppa"),
    el(
      "section",
      { class: "panel" },
      el("p", {}, "Work alongside your people. Go live and share the link."),
      el("label", {}, "What's your session called?", title),
      el("label", {}, "Your name", name),
      el("div", { class: "modes", role: "group", "aria-label": "When" }, now, later),
      when,
      picker,
      goLive,
      error,
    ),
  );
};

/** Resolves to a problem to show, or shows the scheduled session and resolves to "". */
const schedule = async (root: HTMLElement, plan: Plan): Promise<string> => {
  const sessionId = crypto.randomUUID();
  const reply = await fetch(`/api/session/${sessionId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...plan, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  })
    .then((response) => response.json() as Promise<{ hostKey?: string; error?: string }>)
    .catch(() => ({ hostKey: undefined, error: undefined }));
  if (!reply.hostKey) return reply.error ? `Could not schedule: ${reply.error}.` : "Could not reach Cuppa. Try again.";
  saveHostKey(sessionId, reply.hostKey);
  showPreLive(root, sessionId, reply.hostKey, plan);
  return "";
};

const copyRow = (value: string, testId: string): HTMLElement => {
  const field = el("input", { readonly: "", value, "data-testid": testId });
  const copy = el("button", { class: "primary", "data-testid": `copy-${testId}` }, "Copy link");
  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(value).catch(() => field.select());
    copy.textContent = "Copied";
  });
  return el("div", { class: "copy-row" }, field, copy);
};

/** A scheduled session before it goes live: where the host gets both links and starts it. */
const showPreLive = (root: HTMLElement, sessionId: string, hostKey: string, plan: Plan): void => {
  history.replaceState(null, "", `/s/${sessionId}`);
  applyTheme(plan.palette);
  const heading = new Heading();
  heading.show({ title: plan.title, hostName: plan.hostName });
  const goLive = el("button", { class: "primary", "data-testid": "go-live" }, "Go live");
  const error = el("p", { class: "error", "data-testid": "error" });

  goLive.addEventListener("click", async () => {
    goLive.disabled = true;
    error.textContent = "";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      const identity = loadIdentity() ?? signIn(plan.hostName)!;
      await goLiveWith(root, sessionId, identity, plan.title, plan.palette, stream, hostKey);
    } catch (cause) {
      goLive.disabled = false;
      error.textContent = describeMediaError(cause);
    }
  });

  mount(
    root,
    topBar(),
    heading.root,
    el(
      "section",
      { class: "panel", "data-testid": "pre-live" },
      el("p", { class: "status", "data-testid": "starts-at" }, `Starts ${startLabel(plan.startsAt)}`),
      el("div", { class: "field" }, el("span", { class: "legend" }, "Share this link"), copyRow(`${location.origin}/s/${sessionId}`, "share-link")),
      el(
        "div",
        { class: "field" },
        el("span", { class: "legend" }, "Your host link (keep it private)"),
        copyRow(hostLink(sessionId, hostKey), "host-link"),
      ),
      goLive,
      error,
    ),
  );
};

/** The `YYYY-MM-DDTHH:mm` a datetime-local input takes, in the browser's own time zone. */
const toLocalInput = (ms: number): string =>
  new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const goLiveWith = async (
  root: HTMLElement,
  sessionId: string,
  identity: StubIdentity,
  title: SessionTitle,
  palette: Palette,
  stream: MediaStream,
  hostKey: string | null = null,
): Promise<void> => {
  const link = `${location.origin}/s/${sessionId}`;
  let live: LiveSession;
  const tiles = new Tiles(identity.id, (id) => live.remove(id));
  const heading = new Heading();
  const status = el("p", { class: "status", "data-testid": "session-status" }, "You're live");
  const shareLink = el("input", { readonly: "", value: link, "data-testid": "share-link" });
  const copy = el("button", { class: "primary", "data-testid": "copy-link" }, "Copy link");
  const end = el("button", { class: "danger", "data-testid": "end-session" }, "End session");
  const camera = el("button", { class: "toggle", "data-testid": "host-camera-toggle", "aria-pressed": "true" }, "Cam on");
  const mic = el("button", { class: "toggle", "data-testid": "host-mic-toggle", "aria-pressed": "true" }, "Mic on");
  const actions = el("div", { class: "actions" }, el("div", {}, shareLink, copy), el("div", {}, camera, mic, end));
  tiles.strip.append(actions);

  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(link).catch(() => shareLink.select());
    copy.textContent = "Copied";
  });

  live = await startSession({
    sessionId,
    identity,
    role: "host",
    title,
    palette,
    hostKey,
    localStream: stream,
    tiles,
    heading,
    onEnded: () => {
      sessionStorage.removeItem(HOSTING_KEY);
      for (const track of stream.getTracks()) track.stop();
      status.textContent = "Session ended";
      status.dataset.state = "ended";
      actions.remove();
    },
    onError: (message) => {
      status.textContent = message;
    },
  });
  sessionStorage.setItem(HOSTING_KEY, sessionId);
  sessionStorage.setItem(PALETTE_KEY, JSON.stringify(palette));
  end.addEventListener("click", () => live.end());

  const flip = (button: HTMLElement, kind: MediaStreamTrack["kind"], label: string, announce: (on: boolean) => void) =>
    button.addEventListener("click", () => {
      const on = button.getAttribute("aria-pressed") !== "true";
      for (const track of stream.getTracks()) if (track.kind === kind) track.enabled = on;
      button.setAttribute("aria-pressed", String(on));
      button.textContent = `${label} ${on ? "on" : "off"}`;
      announce(on);
    });
  flip(camera, "video", "Cam", (on) => live.announceCamera(on));
  flip(mic, "audio", "Mic", (on) => live.announceMuted(!on));

  mount(root, topBar(status), heading.root, tiles.root);
};

const describeMediaError = (cause: unknown): string =>
  cause instanceof DOMException && cause.name === "NotAllowedError"
    ? "Cuppa needs your camera and microphone. Click the camera icon in the address bar, choose Allow, then press Go live again."
    : "Could not start your camera and microphone. Check that they are connected and not in use.";
