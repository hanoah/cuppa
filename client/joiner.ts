import type { SessionStatus, StubIdentity } from "../shared/protocol.ts";
import { startLabel, untilStart } from "../shared/schedule.ts";
import { el, mount } from "./dom.ts";
import { Heading, topBar } from "./heading.ts";
import { loadIdentity, signIn } from "./identity.ts";
import { fetchStatus, startSession, type LiveSession } from "./session.ts";
import { applyTheme } from "./theme.ts";
import { Tiles } from "./tiles.ts";

const POLL_MS = 2000;

export const showJoiner = (root: HTMLElement, sessionId: string): void => {
  const identity = loadIdentity();
  if (identity) showLobby(root, sessionId, identity);
  else askName(root, sessionId);
};

const askName = (root: HTMLElement, sessionId: string): void => {
  const name = el("input", { "data-testid": "name-input", placeholder: "Your name", maxlength: "40" });
  const error = el("p", { class: "error" });
  const next = el("button", { class: "primary", "data-testid": "continue" }, "Continue");
  next.addEventListener("click", () => {
    const identity = signIn(name.value);
    if (identity) showLobby(root, sessionId, identity);
    else error.textContent = "Enter a name to continue.";
  });
  mount(
    root,
    el("h1", {}, "Cuppa"),
    el("section", { class: "panel" }, el("label", {}, "Your name", name), next, error),
  );
};

const showLobby = (root: HTMLElement, sessionId: string, identity: StubIdentity): void => {
  const status = el("p", { "data-testid": "session-status" });
  const countdown = el("p", { class: "byline", "data-testid": "starts-in", hidden: "" });
  const join = el("button", { class: "primary", "data-testid": "join" }, "Join");
  const panel = el("section", { class: "panel" }, status, countdown);
  const heading = new Heading();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const refresh = async () => {
    const current = await fetchStatus(sessionId).catch(() => null);
    if (!current) {
      status.textContent = "Could not reach Cuppa. Retrying.";
    } else if (current.phase === "ended") {
      return showOver(root);
    } else {
      const isLive = current.phase === "live";
      if (current.palette) applyTheme(current.palette);
      if (current.title && current.hostName) {
        heading.show({ title: current.title, hostName: current.hostName, here: isLive ? current.here : undefined });
      }
      status.textContent = lobbyLine(current);
      const startsAt = current.phase === "scheduled" ? current.startsAt : null;
      countdown.hidden = startsAt === null;
      if (startsAt !== null) countdown.textContent = untilStart(startsAt, Date.now());
      if (!isLive) join.remove();
      else if (!join.isConnected) panel.append(join);
      if (current.phase === "cancelled") return;
    }
    timer = setTimeout(refresh, POLL_MS);
  };

  join.addEventListener("click", () => {
    clearTimeout(timer);
    void enterSession(root, sessionId, identity);
  });

  mount(root, topBar(), heading.root, panel);
  void refresh();
};

const lobbyLine = ({ phase, startsAt }: SessionStatus): string => {
  if (phase === "live") return "Live now.";
  if (phase === "missed") return "This session didn't happen.";
  if (phase === "cancelled") return "This session was cancelled.";
  if (phase === "scheduled" && startsAt !== null) return `Starts ${startLabel(startsAt)}`;
  return "This session isn't live.";
};

const showOver = (root: HTMLElement): void =>
  mount(
    root,
    el("h1", {}, "Cuppa"),
    el("section", { class: "panel" }, el("p", { "data-testid": "session-over" }, "Session over")),
  );

const showRemoved = (root: HTMLElement): void =>
  mount(
    root,
    el("h1", {}, "Cuppa"),
    el(
      "section",
      { class: "panel" },
      el("p", { "data-testid": "session-removed" }, "You were removed from this session"),
    ),
  );

const showLeft = (root: HTMLElement, sessionId: string, identity: StubIdentity): void => {
  const rejoin = el("button", { class: "primary", "data-testid": "rejoin" }, "Rejoin");
  rejoin.addEventListener("click", () => showLobby(root, sessionId, identity));
  mount(
    root,
    el("h1", {}, "Cuppa"),
    el("section", { class: "panel" }, el("p", { "data-testid": "session-left" }, "You left the session"), rejoin),
  );
};

const enterSession = async (root: HTMLElement, sessionId: string, identity: StubIdentity): Promise<void> => {
  const tiles = new Tiles(identity.id);
  const heading = new Heading();
  const status = el("p", { class: "status", "data-testid": "session-status" }, "Joined");
  const help = el("p", { class: "error", "data-testid": "camera-help" });
  const camera = el("button", { class: "toggle", "data-testid": "camera-toggle", "aria-pressed": "false" }, "Cam off");
  const leave = el("button", { "data-testid": "leave" }, "Leave");
  let local: MediaStream | null = null;
  let live: LiveSession;

  const stopLocal = () => {
    for (const track of local?.getTracks() ?? []) track.stop();
    local = null;
  };

  camera.addEventListener("click", async () => {
    help.textContent = "";
    if (local) {
      stopLocal();
      live.setCamera(null);
      camera.setAttribute("aria-pressed", "false");
      camera.textContent = "Cam off";
      return;
    }
    try {
      local = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch {
      help.textContent =
        "Your browser blocked the camera. Click the camera icon in the address bar, choose Allow, then try again.";
      return;
    }
    live.setCamera(local);
    camera.setAttribute("aria-pressed", "true");
    camera.textContent = "Cam on";
  });

  leave.addEventListener("click", () => {
    live.leave();
    stopLocal();
    showLeft(root, sessionId, identity);
  });

  try {
    live = await startSession({
      sessionId,
      identity,
      role: "joiner",
      localStream: null,
      tiles,
      heading,
      onEnded: () => {
        stopLocal();
        showOver(root);
      },
      onRemoved: () => {
        stopLocal();
        showRemoved(root);
      },
      onError: (message) => {
        status.textContent = message;
      },
    });
  } catch {
    status.textContent = "Could not reach the session.";
    return;
  }

  tiles.strip.append(el("div", { class: "actions" }, el("div", {}, camera, leave)));
  mount(root, topBar(status), heading.root, help, tiles.root);
};
