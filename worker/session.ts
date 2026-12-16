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
import { initialRoom, isRemoved, restoredRoom, toRoster, transition, WRONG_HOST_KEY, type Room, type RoomEvent } from "../shared/room.ts";
import { hashHostKey, isMissed, mintHostKey, parseScheduleEdit, parseScheduleRequest, type Schedule } from "../shared/schedule.ts";
import {
  observe,
  parsePlace,
  PLACE_HEADER,
  SESSION_ID_HEADER,
  startTally,
  toRecord,
  type EndReason,
  type Place,
  type Tally,
} from "../shared/tally.ts";

const POLICY_VIOLATION = 1008;

export class Session extends DurableObject {
  private room: Room = initialRoom;
  private readonly sockets = new Map<ParticipantId, WebSocket>();
  private readonly identities = new WeakMap<WebSocket, ParticipantId>();
  private readonly places = new WeakMap<WebSocket, Place>();
  private tally: Tally | null = null;
  private sessionId = "";

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Only `ended`, `cancelled`, the name, the schedule, the removed ids and the tally are persisted: a live room needs open sockets, which keep the object in memory.
    void ctx.blockConcurrencyWhile(async () => {
      this.tally = (await ctx.storage.get<Tally>("tally")) ?? null;
      if (await ctx.storage.get("ended")) this.room = { phase: "ended" };
      else
        this.room = restoredRoom({
          removed: (await ctx.storage.get<ParticipantId[]>("removed")) ?? [],
          title: (await ctx.storage.get<SessionTitle>("title")) ?? null,
          schedule: (await ctx.storage.get<Schedule>("schedule")) ?? null,
          cancelled: (await ctx.storage.get<boolean>("cancelled")) ?? false,
        });
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      this.places.set(server, parsePlace(request.headers.get(PLACE_HEADER)));
      this.sessionId = request.headers.get(SESSION_ID_HEADER) ?? "";
      this.accept(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (new URL(request.url).pathname.endsWith("/schedule")) {
      if (request.method === "POST") return this.schedule(request);
      if (request.method === "PATCH" || request.method === "DELETE") return this.change(request);
    }
    return Response.json(this.status());
  }

  /** Answers with the host key once; only its hash is kept. */
  private async schedule(request: Request): Promise<Response> {
    const body: unknown = await request.json().catch(() => null);
    const parsed = parseScheduleRequest(body, Date.now());
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
    const hostKey = mintHostKey();
    const schedule: Schedule = { ...parsed.value, hostKeyHash: await hashHostKey(hostKey) };
    const result = transition(this.room, { type: "schedule", schedule });
    if (!result.ok) return Response.json({ error: result.error }, { status: 409 });
    this.room = result.value;
    await this.ctx.storage.put("schedule", schedule);
    return Response.json({ hostKey });
  }

  /** PATCH edits a scheduled session and DELETE cancels it; both need the host key. */
  private async change(request: Request): Promise<Response> {
    const body: unknown = await request.json().catch(() => null);
    const hostKey = typeof body === "object" && body !== null ? (body as Record<string, unknown>).hostKey : undefined;
    if (typeof hostKey !== "string" || hostKey.length > 100) return Response.json({ error: WRONG_HOST_KEY }, { status: 403 });
    let event: RoomEvent = { type: "cancel", hostKeyHash: await hashHostKey(hostKey) };
    if (request.method === "PATCH") {
      const parsed = parseScheduleEdit(body, Date.now());
      if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
      event = { type: "edit", hostKeyHash: event.hostKeyHash, edit: parsed.value };
    }
    // Hashing yields, so the room is read only after it.
    if (this.status().phase === "missed") return Response.json({ error: "this session didn't happen" }, { status: 409 });
    const result = transition(this.room, event);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.error === WRONG_HOST_KEY ? 403 : 409 });
    this.room = result.value;
    if (this.room.phase === "cancelled") await this.ctx.storage.put("cancelled", true);
    else if (this.room.phase === "scheduled") {
      const { phase, removed, ...schedule } = this.room;
      await this.ctx.storage.put("schedule", schedule satisfies Schedule);
    }
    return Response.json(this.status());
  }

  private status(): SessionStatus {
    const room = this.room;
    const live = room.phase === "live" ? room : null;
    const scheduled = room.phase === "scheduled" ? room : null;
    const cancelled = room.phase === "cancelled" ? room : null;
    // A tally exists once the session has gone live, so a restored schedule with one is not missed.
    const missed = scheduled !== null && this.tally === null && isMissed(scheduled.startsAt, Date.now());
    return {
      phase: missed ? "missed" : room.phase,
      title: live?.title ?? scheduled?.title ?? cancelled?.title ?? null,
      hostName: live?.host.name ?? scheduled?.hostName ?? cancelled?.hostName ?? null,
      here: live ? 1 + live.joiners.size : 0,
      palette: live?.palette ?? scheduled?.palette ?? cancelled?.palette ?? null,
      startsAt: scheduled?.startsAt ?? null,
      hostTimeZone: scheduled?.hostTimeZone ?? null,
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

    if (message.type === "hello") return void this.onHello(socket, self, message);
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

  private async onHello(
    socket: WebSocket,
    self: ParticipantId | undefined,
    message: Extract<ClientMessage, { type: "hello" }>,
  ): Promise<void> {
    if (self) return send(socket, { type: "error", message: "already said hello" });
    const hostKeyHash = message.role === "host" && message.hostKey ? await hashHostKey(message.hostKey) : undefined;
    // Hashing yields, so the room and this socket's identity are read only after it.
    if (this.identities.has(socket)) return send(socket, { type: "error", message: "already said hello" });
    const { id, name, role } = message;
    const wasLive = this.room.phase === "live";
    const result = transition(this.room, {
      type: "hello",
      title: message.role === "host" ? message.title : undefined,
      palette: message.role === "host" ? message.palette : undefined,
      hostKeyHash,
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
    if (!wasLive && result.value.phase === "live") {
      void this.ctx.storage.put("title", result.value.title);
      this.tally ??= startTally(this.sessionId, result.value, new Date().toISOString(), this.places.get(socket) ?? parsePlace(null));
    }
    this.update(result.value);
    this.broadcastRoster();
  }

  private apply(socket: WebSocket, event: RoomEvent): void {
    const result = transition(this.room, event);
    if (!result.ok) return send(socket, { type: "error", message: result.error });
    this.update(result.value);
    if (this.room.phase === "ended") return this.finish();
    this.broadcastRoster();
  }

  private onRemove(socket: WebSocket, by: ParticipantId, id: ParticipantId): void {
    const result = transition(this.room, { type: "remove", by, id });
    if (!result.ok) return send(socket, { type: "error", message: result.error });
    this.update(result.value);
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
    this.update(result.value);
    this.broadcastRoster();
    if (this.sockets.size === 0) this.record("abandoned");
  }

  private update(room: Room): void {
    this.room = room;
    if (room.phase !== "live" || !this.tally) return;
    const next = observe(this.tally, room);
    if (next === this.tally) return;
    this.tally = next;
    void this.ctx.storage.put("tally", next);
  }

  /** Writes the session's row; a host who comes back after an abandon overwrites it. Never awaited, so it cannot hold up the room. */
  private record(reason: EndReason): void {
    if (!this.tally) return;
    const row = toRecord(this.tally, new Date().toISOString(), reason);
    const columns = Object.keys(row);
    const write = this.env.SESSIONS_DB.prepare(
      `INSERT OR REPLACE INTO sessions (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    )
      .bind(...Object.values(row))
      .run()
      .catch((error: unknown) => console.error(`session ${row.session_id} not recorded: ${String(error)}`));
    this.ctx.waitUntil(write);
  }

  private finish(): void {
    this.record("ended");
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
