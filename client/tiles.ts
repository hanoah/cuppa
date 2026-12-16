import type { Participant, ParticipantId } from "../shared/protocol.ts";
import { el } from "./dom.ts";

const CONFIRM_MS = 3000;

type Tile = { root: HTMLElement; video: HTMLVideoElement };

export class Tiles {
  readonly strip = el("div", { class: "strip", "data-testid": "strip" });
  private readonly stage = el("div", { class: "stage" }, this.strip);
  private readonly people = el("div", { class: "people panel" });
  readonly root = el("div", { class: "tiles", "data-testid": "tiles" }, this.stage, this.people);
  private readonly tiles = new Map<ParticipantId, Tile>();
  private readonly streams = new Map<ParticipantId, MediaStream>();

  constructor(
    private readonly selfId: ParticipantId,
    private readonly onRemove?: (id: ParticipantId) => void,
  ) {}

  update(participants: Participant[]): void {
    const present = new Set(participants.map((p) => p.id));
    for (const [id, tile] of this.tiles) {
      if (present.has(id)) continue;
      tile.root.remove();
      this.tiles.delete(id);
      this.streams.delete(id);
    }
    for (const participant of participants) this.render(participant);
  }

  setStream(id: ParticipantId, stream: MediaStream | null): void {
    if (stream) this.streams.set(id, stream);
    else this.streams.delete(id);
    const tile = this.tiles.get(id);
    if (tile) this.attach(id, tile);
  }

  private render(participant: Participant): void {
    let tile = this.tiles.get(participant.id);
    if (!tile) {
      const video = el("video", { autoplay: "", playsinline: "" });
      video.muted = participant.id === this.selfId;
      const root = el("div", { class: "tile" }, video, el("span", { class: "label" }));
      if (this.onRemove && participant.role === "joiner" && participant.id !== this.selfId) {
        const remove = this.removeButton(participant.id);
        root.append(remove);
        root.addEventListener("click", (event) => {
          if (!remove.contains(event.target as Node)) root.toggleAttribute("data-revealed");
        });
      }
      if (participant.role === "host") this.stage.prepend(root);
      else if (participant.id === this.selfId) this.strip.prepend(root);
      else this.people.append(root);
      tile = { root, video };
      this.tiles.set(participant.id, tile);
      this.attach(participant.id, tile);
    }
    tile.root.dataset.tile = participant.name;
    tile.root.dataset.role = participant.role;
    tile.root.dataset.camera = String(participant.camera);
    tile.root.dataset.muted = String(participant.muted);
    tile.root.dataset.initial = participant.name.charAt(0).toUpperCase();
    if (participant.id === this.selfId) tile.root.dataset.self = "true";
    tile.root.querySelector(".label")!.textContent =
      participant.id === this.selfId ? "You" : participant.name;
  }

  private removeButton(id: ParticipantId): HTMLButtonElement {
    const button = el("button", { class: "remove", "data-testid": "remove-joiner" }, "Remove");
    let reset: ReturnType<typeof setTimeout> | undefined;
    button.addEventListener("click", () => {
      if (button.dataset.armed) {
        clearTimeout(reset);
        this.onRemove?.(id);
        return;
      }
      button.dataset.armed = "true";
      button.textContent = "Tap again to remove";
      reset = setTimeout(() => {
        delete button.dataset.armed;
        button.textContent = "Remove";
      }, CONFIRM_MS);
    });
    return button;
  }

  private attach(id: ParticipantId, tile: Tile): void {
    const stream = this.streams.get(id) ?? null;
    if (tile.video.srcObject === stream) return;
    tile.video.srcObject = stream;
    if (stream) void tile.video.play().catch(() => {});
  }
}
