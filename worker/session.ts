import { DurableObject } from "cloudflare:workers";
import {
  parseClientMessage,
  type ClientMessage,
  type ConnectionId,
  type ParticipantId,
  type ServerMessage,
  type SessionStatus,
  type SessionTitle,
} from "../shared/protocol.ts";
import { initialRoom, isRemoved, restoredRoom, toRoster, transition, type Room, type RoomEvent } from "../shared/room.ts";

const POLICY_VIOLATION = 1008;

export class Session extends DurableObject {
  private room: Room = initialRoom;
  private readonly sockets = new Map<ParticipantId, WebSocket>();
  private readonly identities = new WeakMap<WebSocket, ParticipantId>();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Only `ended`, the name and the removed ids are persisted: a live room needs open sockets, which keep the object in memory.
    void ctx.blockConcurrencyWhile(async () => {
      if (await ctx.storage.get("ended")) this.room = { phase: "ended" };
      else
        this.room = restoredRoom({
          removed: (await ctx.storage.get<ParticipantId[]>("removed")) ?? [],
          title: (await ctx.storage.get<SessionTitle>("title")) ?? null,
        });
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      this.accept(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    return Response.json(this.status());
  }

  private status(): SessionStatus {
    const live = this.room.phase === "live" ? this.room : null;
    return {
      phase: this.room.phase,
      title: live?.title ?? null,
      hostName: live?.host.name ?? null,
      here: live ? 1 + live.joiners.size : 0,
      palette: live?.palette ?? null,
    };
  }

  private accept(socket: WebSocket): void {
    socket.accept();
    socket.addEventListener("message", (event) => this.onMessage(socket, event.data));
    socket.addEventListener("close", () => this.onClose(socket));
  }

  private onMessage(socket: WebSocket, raw: unknown): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return send(socket, { type: "error", message: parsed.error });
    const message = parsed.value;
    const self = this.identities.get(socket);

    if (message.type === "hello") return this.onHello(socket, self, message);
    if (!self) return send(socket, { type: "error", message: "say hello first" });

    switch (message.type) {
      case "camera":
        return this.apply(socket, { type: "camera", id: self, on: message.on });
      case "mute":
        return this.apply(socket, { type: "mute", id: self, muted: message.muted });
      case "remove":
        return this.onRemove(socket, self, message.id);
      case "end":
        return this.apply(socket, { type: "end", by: self });
      case "signal":
        return this.relay(socket, self, message);
    }
  }

  private onHello(
    socket: WebSocket,
    self: ParticipantId | undefined,
    message: Extract<ClientMessage, { type: "hello" }>,
  ): void {
    if (self) return send(socket, { type: "error", message: "already said hello" });
    const { id, name, role } = message;
    const wasWaiting = this.room.phase === "waiting";
    const result = transition(this.room, {
      type: "hello",
      title: message.role === "host" ? message.title : undefined,
      palette: message.role === "host" ? message.palette : undefined,
      participant: {
        id,
        name,
        role,
        camera: role === "host",
        muted: false,
        connectionId: crypto.randomUUID() as ConnectionId,
      },
    });
    if (!result.ok) {
      send(socket, isRemoved(this.room, id) ? { type: "removed" } : { type: "error", message: result.error });
      return socket.close(POLICY_VIOLATION, result.error.slice(0, 100));
    }

    const previous = this.sockets.get(id);
    this.identities.set(socket, id);
    this.sockets.set(id, socket);
    if (previous) {
      this.identities.delete(previous);
      previous.close(POLICY_VIOLATION, "replaced by a newer connection");
    }
    this.room = result.value;
    if (wasWaiting && this.room.phase === "live") void this.ctx.storage.put("title", this.room.title);
    this.broadcastRoster();
  }

  private apply(socket: WebSocket, event: RoomEvent): void {
    const result = transition(this.room, event);
    if (!result.ok) return send(socket, { type: "error", message: result.error });
    this.room = result.value;
    if (this.room.phase === "ended") return this.finish();
    this.broadcastRoster();
  }

  private onRemove(socket: WebSocket, by: ParticipantId, id: ParticipantId): void {
    const result = transition(this.room, { type: "remove", by, id });
    if (!result.ok) return send(socket, { type: "error", message: result.error });
    this.room = result.value;
    if (this.room.phase === "live") void this.ctx.storage.put("removed", [...this.room.removed]);
    const target = this.sockets.get(id);
    if (target) {
      this.sockets.delete(id);
      this.identities.delete(target);
      send(target, { type: "removed" });
      target.close(1000, "removed by the host");
    }
    this.broadcastRoster();
  }

  private relay(socket: WebSocket, from: ParticipantId, message: Extract<ClientMessage, { type: "signal" }>): void {
    const target = this.sockets.get(message.to);
    if (!target) return;
    send(target, { type: "signal", from, data: message.data });
  }

  private onClose(socket: WebSocket): void {
    const id = this.identities.get(socket);
    if (!id || this.sockets.get(id) !== socket) return;
    this.sockets.delete(id);
    const result = transition(this.room, { type: "leave", id });
    if (!result.ok) return;
    this.room = result.value;
    this.broadcastRoster();
  }

  private finish(): void {
    void this.ctx.storage.put("ended", true);
    for (const socket of this.sockets.values()) {
      send(socket, { type: "ended" });
      socket.close(1000, "session ended");
    }
    this.sockets.clear();
  }

  private broadcastRoster(): void {
    const roster = toRoster(this.room);
    for (const socket of this.sockets.values()) send(socket, roster);
  }
}

const send = (socket: WebSocket, message: ServerMessage): void => {
  socket.send(JSON.stringify(message));
};
