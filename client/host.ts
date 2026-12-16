import { el, mount } from "./dom.ts";
import { loadIdentity, signIn } from "./identity.ts";
import { startSession, type LiveSession } from "./session.ts";
import { Tiles } from "./tiles.ts";

export const showHost = (root: HTMLElement): void => {
  const name = el("input", { "data-testid": "name-input", placeholder: "Your name", maxlength: "40" });
  name.value = loadIdentity()?.name ?? "";
  const error = el("p", { class: "error", "data-testid": "error" });
  const goLive = el("button", { class: "primary", "data-testid": "go-live" }, "Go live");

  goLive.addEventListener("click", async () => {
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
      await goLiveWith(root, sessionId, identity, stream);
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
      goLive,
      error,
    ),
  );
};

const goLiveWith = async (
  root: HTMLElement,
  sessionId: string,
  identity: NonNullable<ReturnType<typeof loadIdentity>>,
  stream: MediaStream,
): Promise<void> => {
  const link = `${location.origin}/s/${sessionId}`;
  let live: LiveSession;
  const tiles = new Tiles(identity.id, (id) => live.remove(id));
  const status = el("p", { class: "status", "data-testid": "session-status" }, "You're live");
  const shareLink = el("input", { readonly: "", value: link, "data-testid": "share-link" });
  const copy = el("button", { class: "primary", "data-testid": "copy-link" }, "Copy link");
  const end = el("button", { class: "danger", "data-testid": "end-session" }, "End session");
  const controls = el("div", { class: "row" }, shareLink, copy);
  const camera = el("button", { class: "toggle", "data-testid": "host-camera-toggle", "aria-pressed": "true" }, "Camera on");
  const mic = el("button", { class: "toggle", "data-testid": "host-mic-toggle", "aria-pressed": "true" }, "Mic on");
  const media = el("div", { class: "row" }, camera, mic);

  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(link).catch(() => shareLink.select());
    copy.textContent = "Copied";
  });

  live = await startSession({
    sessionId,
    identity,
    role: "host",
    localStream: stream,
    tiles,
    onEnded: () => {
      for (const track of stream.getTracks()) track.stop();
      status.textContent = "Session ended";
      status.dataset.state = "ended";
      controls.remove();
      media.remove();
      end.remove();
    },
    onError: (message) => {
      status.textContent = message;
    },
  });
  end.addEventListener("click", () => live.end());

  const flip = (button: HTMLElement, kind: MediaStreamTrack["kind"], label: string, announce: (on: boolean) => void) =>
    button.addEventListener("click", () => {
      const on = button.getAttribute("aria-pressed") !== "true";
      for (const track of stream.getTracks()) if (track.kind === kind) track.enabled = on;
      button.setAttribute("aria-pressed", String(on));
      button.textContent = `${label} ${on ? "on" : "off"}`;
      announce(on);
    });
  flip(camera, "video", "Camera", (on) => live.announceCamera(on));
  flip(mic, "audio", "Mic", (on) => live.announceMuted(!on));

  mount(
    root,
    el("header", { class: "top" }, el("h1", {}, "Cuppa"), status, end),
    controls,
    media,
    tiles.root,
  );
};

const describeMediaError = (cause: unknown): string =>
  cause instanceof DOMException && cause.name === "NotAllowedError"
    ? "Cuppa needs your camera and microphone. Click the camera icon in the address bar, choose Allow, then press Go live again."
    : "Could not start your camera and microphone. Check that they are connected and not in use.";
