import { parseIceServers, STUN_ONLY, type IceServer } from "../shared/ice.ts";
import type { ParticipantId, Role, ServerMessage, SessionStatus, StubIdentity } from "../shared/protocol.ts";
import { Mesh } from "./mesh.ts";
import { connectSession, type SessionSocket } from "./socket.ts";
import type { Tiles } from "./tiles.ts";

export type SessionOptions = {
  sessionId: string;
  identity: StubIdentity;
  role: Role;
  localStream: MediaStream | null;
  tiles: Tiles;
  onEnded: () => void;
  onRemoved?: () => void;
  onError: (message: string) => void;
};

export type LiveSession = {
  setCamera: (stream: MediaStream | null) => void;
  announceCamera: (on: boolean) => void;
  announceMuted: (muted: boolean) => void;
  end: () => void;
  leave: () => void;
  remove: (id: ParticipantId) => void;
};

export const fetchStatus = async (sessionId: string): Promise<SessionStatus> =>
  (await fetch(`/api/session/${sessionId}`)).json() as Promise<SessionStatus>;

const loadIceServers = (): Promise<IceServer[]> =>
  fetch("/api/ice")
    .then((response) => response.json())
    .then(parseIceServers, () => null)
    .then((servers) => servers ?? STUN_ONLY);

export const startSession = async (options: SessionOptions): Promise<LiveSession> => {
  const { sessionId, identity, role, tiles } = options;
  let finished = false;
  let socket: SessionSocket;

  const mesh = new Mesh(identity.id, await loadIceServers(), {
    sendSignal: (to, data) => socket.send({ type: "signal", to, data }),
    onRemoteStream: (peer, stream) => tiles.setStream(peer, stream),
  });
  mesh.setLocalStream(options.localStream);
  tiles.setStream(identity.id, options.localStream);

  const finish = () => {
    if (finished) return;
    finished = true;
    mesh.closeAll();
    options.onEnded();
  };

  const removed = () => {
    if (finished) return;
    finished = true;
    mesh.closeAll();
    (options.onRemoved ?? options.onEnded)();
  };

  const onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case "roster": {
        const everyone = message.host ? [message.host, ...message.joiners] : message.joiners;
        tiles.update(everyone);
        mesh.sync(everyone);
        return;
      }
      case "signal":
        mesh.handleSignal(message.from, message.data).catch(console.error);
        return;
      case "ended":
        return finish();
      case "removed":
        return removed();
      case "error":
        return options.onError(message.message);
    }
  };

  socket = await connectSession(sessionId, onMessage, () => {
    if (!finished) options.onError("Lost the connection to the session.");
  });
  socket.send({ type: "hello", id: identity.id, name: identity.name, role });

  return {
    setCamera: (stream) => {
      mesh.setLocalStream(stream);
      tiles.setStream(identity.id, stream);
      socket.send({ type: "camera", on: stream !== null });
    },
    announceCamera: (on) => socket.send({ type: "camera", on }),
    announceMuted: (muted) => socket.send({ type: "mute", muted }),
    end: () => socket.send({ type: "end" }),
    leave: () => {
      finished = true;
      mesh.closeAll();
      socket.close();
    },
    remove: (id) => socket.send({ type: "remove", id }),
  };
};
