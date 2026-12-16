import { parsePalette, POSTER, type Palette } from "../shared/palette.ts";
import type { StubIdentity } from "../shared/protocol.ts";
import { el, mount } from "./dom.ts";
import { loadIdentity, signIn } from "./identity.ts";
import { fetchStatus, startSession, type LiveSession } from "./session.ts";
import { palettePicker } from "./theme.ts";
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

const resume = async (root: HTMLElement, sessionId: string, identity: StubIdentity): Promise<void> => {
  const status = await fetchStatus(sessionId).catch(() => null);
  if (status?.phase !== "live") {
    sessionStorage.removeItem(HOSTING_KEY);
    return showGoLive(root);
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    await goLiveWith(root, sessionId, identity, savedPalette(), stream);
  } catch (cause) {
    sessionStorage.removeItem(HOSTING_KEY);
    showGoLive(root, describeMediaError(cause));
  }
};

const showGoLive = (root: HTMLElement, problem = ""): void => {
  const name = el("input", { "data-testid": "name-input", placeholder: "Your name", maxlength: "40" });
  name.value = loadIdentity()?.name ?? "";
  const error = el("p", { class: "error", "data-testid": "error" }, problem);
  const goLive = el("button", { class: "primary", "data-testid": "go-live" }, "Go live");
  let palette: Palette | null = POSTER;
  const picker = palettePicker((chosen) => {
    palette = chosen;
    goLive.disabled = !chosen;
  });

  goLive.addEventListener("click", async () => {
    if (!palette) return;
    const chosen = palette;
    const identity = signIn(name.value);
    if (!identity) {
      error.textContent = "Enter a name to go live.";
      return;
    }
    goLive.disabled = true;
    error.textContent = "";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      const sessionId = crypto.randomUUID();
      await goLiveWith(root, sessionId, identity, chosen, stream);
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
      el("label", {}, "Your name", name),
      picker,
      goLive,
      error,
    ),
  );
};

const goLiveWith = async (
  root: HTMLElement,
  sessionId: string,
  identity: StubIdentity,
  palette: Palette,
  stream: MediaStream,
): Promise<void> => {
  const link = `${location.origin}/s/${sessionId}`;
  let live: LiveSession;
  const tiles = new Tiles(identity.id, (id) => live.remove(id));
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
    palette,
    localStream: stream,
    tiles,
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

  mount(
    root,
    el("header", { class: "top" }, el("h1", {}, "Cuppa"), status),
    tiles.root,
  );
};

const describeMediaError = (cause: unknown): string =>
  cause instanceof DOMException && cause.name === "NotAllowedError"
    ? "Cuppa needs your camera and microphone. Click the camera icon in the address bar, choose Allow, then press Go live again."
    : "Could not start your camera and microphone. Check that they are connected and not in use.";
