import { parsePalette, POSTER, type Palette } from "../shared/palette.ts";
import { parseSessionTitle, type SessionTitle, type StubIdentity } from "../shared/protocol.ts";
import { MAX_AHEAD_MS, startLabel, untilStart, type Instant } from "../shared/schedule.ts";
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
  if (status?.phase === "cancelled" && title && hostName && palette) return showCancelled(root, { title, hostName, palette });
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

const RELATIVE_TICK_MS = 30_000;

/** A scheduled session before it goes live: where the host gets both links, starts it, edits it or cancels it. */
const showPreLive = (root: HTMLElement, sessionId: string, hostKey: string, plan: Plan): void => {
  history.replaceState(null, "", `/s/${sessionId}`);
  applyTheme(plan.palette);
  const heading = new Heading();
  heading.show({ title: plan.title, hostName: plan.hostName });
  const relative = el("p", { class: "byline", "data-testid": "starts-in" }, untilStart(plan.startsAt, Date.now()));
  const tick = setInterval(() => {
    if (!relative.isConnected) return clearInterval(tick);
    relative.textContent = untilStart(plan.startsAt, Date.now());
  }, RELATIVE_TICK_MS);
  const goLive = el("button", { class: "primary", "data-testid": "go-live" }, "Go live");
  const edit = el("button", { "data-testid": "edit-session" }, "Edit");
  const cancel = el("button", { "data-testid": "cancel-session" }, "Cancel session");
  const manage = el("div", { class: "row" }, edit, cancel);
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
  edit.addEventListener("click", () => showEditSchedule(root, sessionId, hostKey, plan));
  cancel.addEventListener("click", () => {
    const confirm = el("button", { class: "danger", "data-testid": "confirm-cancel" }, "Yes, cancel it");
    const keep = el("button", { "data-testid": "keep-session" }, "Keep it");
    const ask = el(
      "div",
      { class: "confirm", role: "alertdialog", "aria-labelledby": "cancel-question", "data-testid": "cancel-confirm" },
      el("p", { id: "cancel-question" }, "Cancel this session? Anyone with the link will see it was cancelled."),
      el("div", { class: "row" }, confirm, keep),
    );
    keep.addEventListener("click", () => ask.replaceWith(manage));
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      const problem = await changeSchedule(sessionId, "DELETE", { hostKey });
      if (!problem) return showCancelled(root, plan);
      confirm.disabled = false;
      error.textContent = problem;
    });
    manage.replaceWith(ask);
    keep.focus();
  });

  mount(
    root,
    topBar(),
    heading.root,
    el(
      "section",
      { class: "panel", "data-testid": "pre-live" },
      el("p", { class: "status", "data-testid": "starts-at" }, `Starts ${startLabel(plan.startsAt)}`),
      relative,
      el("div", { class: "field" }, el("span", { class: "legend" }, "Share this link"), copyRow(`${location.origin}/s/${sessionId}`, "share-link")),
      el(
        "div",
        { class: "field" },
        el("span", { class: "legend" }, "Your host link (keep it private)"),
        copyRow(hostLink(sessionId, hostKey), "host-link"),
      ),
      goLive,
      manage,
      error,
    ),
  );
};

/** The schedule form again, filled in with the session as it stands. The share link does not change. */
const showEditSchedule = (root: HTMLElement, sessionId: string, hostKey: string, plan: Plan): void => {
  const title = el("input", { "data-testid": "title-input", maxlength: "60", value: plan.title });
  const startsAt = el("input", {
    type: "datetime-local",
    "data-testid": "starts-at-input",
    value: toLocalInput(plan.startsAt),
    min: toLocalInput(Date.now()),
    max: toLocalInput(Date.now() + MAX_AHEAD_MS),
  });
  const save = el("button", { class: "primary", "data-testid": "save-edit" }, "Save");
  const back = el("button", { "data-testid": "back" }, "Back");
  const error = el("p", { class: "error", "data-testid": "error" });
  let palette: Palette | null = plan.palette;
  const picker = palettePicker((chosen) => {
    palette = chosen;
    save.disabled = !chosen;
  }, plan.palette);
  for (const input of [title, startsAt]) input.addEventListener("input", () => (error.textContent = ""));

  back.addEventListener("click", () => showPreLive(root, sessionId, hostKey, plan));
  save.addEventListener("click", async () => {
    const sessionTitle = parseSessionTitle(title.value);
    if (!sessionTitle) {
      error.textContent = "Name your session.";
      return;
    }
    const at = new Date(startsAt.value).getTime();
    if (!(at > Date.now())) {
      error.textContent = "Pick a start time in the future.";
      return;
    }
    if (!palette) return;
    const next: Plan = { ...plan, title: sessionTitle, palette, startsAt: at as Instant };
    save.disabled = true;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const problem = await changeSchedule(sessionId, "PATCH", { hostKey, title: next.title, startsAt: next.startsAt, palette, timeZone });
    save.disabled = false;
    if (problem) error.textContent = problem;
    else showPreLive(root, sessionId, hostKey, next);
  });

  mount(
    root,
    topBar(),
    el("h1", {}, "Edit session"),
    el(
      "section",
      { class: "panel", "data-testid": "edit-schedule" },
      el("label", {}, "What's your session called?", title),
      el("label", {}, "When does it start?", startsAt),
      picker,
      el("div", { class: "row" }, save, back),
      error,
    ),
  );
};

/** Resolves to a problem to show, or "" once the session has the change. */
const changeSchedule = async (sessionId: string, method: "PATCH" | "DELETE", body: object): Promise<string> => {
  const reply = await fetch(`/api/session/${sessionId}/schedule`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!reply) return "Could not reach Cuppa. Try again.";
  if (reply.ok) return "";
  const { error } = (await reply.json().catch(() => ({}))) as { error?: string };
  return `Could not ${method === "PATCH" ? "save" : "cancel"}: ${error ?? "something went wrong"}.`;
};

const showCancelled = (root: HTMLElement, { title, hostName, palette }: Omit<Plan, "startsAt">): void => {
  applyTheme(palette);
  const heading = new Heading();
  heading.show({ title, hostName });
  mount(
    root,
    topBar(),
    heading.root,
    el("section", { class: "panel" }, el("p", { class: "status", "data-testid": "session-status" }, "This session was cancelled.")),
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
