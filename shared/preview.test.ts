import { describe, expect, it } from "vitest";
import { PRESETS } from "./palette.ts";
import type { SessionStatus, SessionTitle } from "./protocol.ts";
import type { Instant, TimeZone } from "./schedule.ts";
import { headTags, previewOf } from "./preview.ts";

const ORIGIN = "https://cuppa.example";
const blush = PRESETS.find((preset) => preset.id === "blush")!.palette;

const status = (overrides: Partial<SessionStatus>): SessionStatus => ({
  phase: "live",
  title: "Sunday deep work" as SessionTitle,
  hostName: "Hana",
  here: 1,
  palette: blush,
  startsAt: null,
  hostTimeZone: null,
  ...overrides,
});

const tags = (html: string): Record<string, string> =>
  Object.fromEntries(
    [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]),
  );

describe("link preview tags", () => {
  it("names the host and the session when live", () => {
    const meta = tags(headTags(previewOf("abc", status({})), ORIGIN));
    expect(meta["og:title"]).toBe("Body double with Hana · live now");
    expect(meta["og:description"]).toBe("Sunday deep work · Cuppa, live body doubling");
    expect(meta["og:image"]).toBe("https://cuppa.example/api/session/abc/card.png");
    expect(meta["twitter:card"]).toBe("summary_large_image");
  });

  it("says it starts soon when the host is known but not live yet", () => {
    const meta = tags(headTags(previewOf("abc", status({ phase: "waiting" })), ORIGIN));
    expect(meta["og:title"]).toBe("Body double with Hana · starts soon");
  });

  it("gives the start in the host's time zone when scheduled", () => {
    const scheduled = status({
      phase: "scheduled",
      here: 0,
      startsAt: Date.UTC(2026, 11, 19, 20, 0) as Instant,
      hostTimeZone: "America/New_York" as TimeZone,
    });
    const meta = tags(headTags(previewOf("abc", scheduled), ORIGIN));
    expect(meta["og:title"]).toBe("Body double with Hana · Sat 19 Dec, 3:00 pm EST");
    expect(meta["og:description"]).toBe("Sunday deep work · Cuppa, live body doubling");
  });

  it.each([
    ["missed", status({ phase: "missed", startsAt: 0 as Instant, hostTimeZone: "UTC" as TimeZone })],
    ["ended", status({ phase: "ended" })],
    ["cancelled", status({ phase: "cancelled", here: 0 })],
    ["unknown", status({ phase: "waiting", hostName: null, title: null, palette: null })],
    ["unreachable", null],
  ])("falls back to the brand card when the session is %s", (_, value) => {
    const meta = tags(headTags(previewOf("abc", value), ORIGIN));
    expect(meta["og:title"]).toBe("Cuppa · Live body doubling");
    expect(meta["og:image"]).toBe("https://cuppa.example/card.png");
    expect(meta["twitter:card"]).toBe("summary_large_image");
  });

  it("escapes host and session names", () => {
    const html = headTags(
      previewOf(
        "abc",
        status({ hostName: `<script>alert(1)</script>`, title: `"Deep" & <b>work</b>` as SessionTitle }),
      ),
      ORIGIN,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(tags(html)["og:title"]).toBe("Body double with &lt;script&gt;alert(1)&lt;/script&gt; · live now");
    expect(tags(html)["og:description"]).toBe(
      "&quot;Deep&quot; &amp; &lt;b&gt;work&lt;/b&gt; · Cuppa, live body doubling",
    );
  });
});
