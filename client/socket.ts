import type { ClientMessage, ServerMessage } from "../shared/protocol.ts";

export type SessionSocket = {
  send: (message: ClientMessage) => void;
  close: () => void;
};

export const connectSession = (
  sessionId: string,
  onMessage: (message: ServerMessage) => void,
  onClose: () => void,
): Promise<SessionSocket> =>
  new Promise((resolve, reject) => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/api/session/${sessionId}/ws`);
    ws.addEventListener("message", (event) => onMessage(JSON.parse(String(event.data)) as ServerMessage));
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", () => reject(new Error("could not reach the session")));
    ws.addEventListener("open", () =>
      resolve({
        send: (message) => ws.send(JSON.stringify(message)),
        close: () => ws.close(),
      }),
    );
  });
