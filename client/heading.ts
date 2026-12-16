import type { SessionTitle } from "../shared/protocol.ts";
import { el } from "./dom.ts";

export type SessionInfo = { title: SessionTitle; hostName: string; here: number };

export const topBar = (...right: HTMLElement[]): HTMLElement =>
  el("header", { class: "top" }, el("p", { class: "mark" }, "Cuppa"), ...right);

export class Heading {
  private readonly title = el("h1", { class: "title", "data-testid": "session-title" });
  private readonly byline = el("p", { class: "byline", "data-testid": "session-byline" });
  readonly root = el("div", { class: "heading", hidden: "" }, this.title, this.byline);

  show({ title, hostName, here }: SessionInfo): void {
    this.title.textContent = title;
    this.byline.textContent = `with ${hostName} · ${here} here`;
    this.root.hidden = false;
  }
}
