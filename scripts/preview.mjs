import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { BASE, startServer } from "./server.mjs";
import { startLabel } from "../shared/schedule.ts";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const BRAND_CARD = new URL("../public/card.png", import.meta.url).pathname;
const MARGIN = 40;
const LONG_NAME = "Wrapping up the quarterly budget and clearing my whole inbox";
const UNBROKEN = "W".repeat(60);

const check = (label, condition) => {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
};

const goLive = (sessionId, title, palette, name = "Hana") =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${sessionId}/ws`);
    const id = `host${Math.random().toString(36).slice(2, 10)}`;
    socket.addEventListener("open", () =>
      socket.send(JSON.stringify({ type: "hello", id, name, role: "host", title, palette })),
    );
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "roster" && message.phase === "live") resolve(socket);
      else reject(new Error(`could not go live: ${event.data}`));
    });
  });

/** Schedules a session three days out, on the hour plus `minutes`. */
const schedule = async (sessionId, title, palette, timeZone, minutes) => {
  const startsAt = Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3 * 86_400_000 + minutes * 60_000;
  const response = await fetch(`${BASE}/api/session/${sessionId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, hostName: "Hana", palette, startsAt, timeZone }),
  });
  if (!response.ok) throw new Error(`could not schedule: ${await response.text()}`);
  return startsAt;
};

const metaTags = (html) =>
  Object.fromEntries(
    [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );

const png = async (path) => {
  const response = await fetch(`${BASE}${path}`);
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    cache: response.headers.get("cache-control"),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
};

const size = (bytes) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

/** Pixels in the card's outer margin that differ from its corner colour: anything there is text that overflowed. */
const strayMarginPixels = (page, bytes) =>
  page.evaluate(
    async ({ src, margin }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
      const at = (x, y) => data.slice((y * width + x) * 4, (y * width + x) * 4 + 3).join();
      const bg = at(0, 0);
      let stray = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const inMargin = x < margin || x >= width - margin || y < margin || y >= height - margin;
          if (inMargin && at(x, y) !== bg) stray++;
        }
      return stray;
    },
    { src: `data:image/png;base64,${bytes.toString("base64")}`, margin: MARGIN },
  );

const bubble = (src, title, domain) => `
  <div class="bubble"><img src="${src}"><div class="foot"><div class="t">${title}</div><div class="d">${domain}</div></div></div>`;

const IMESSAGE_CSS = `
  body{margin:0;background:#000;padding:28px;font:15px/1.3 -apple-system,Helvetica,Arial,sans-serif;display:flex;gap:36px;flex-wrap:wrap;align-items:flex-start}
  .bubble{width:300px;border-radius:18px;overflow:hidden;background:#3a3a3c}
  img{display:block;width:300px;height:157px}
  .foot{padding:9px 14px 11px}
  .t{font-weight:600;color:#fff;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .d{font-size:13px;color:#a1a1a6}`;

const server = await startServer();
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
const sockets = [];

try {
  const run = Date.now().toString(36);
  const cards = [
    { file: "card-blush", title: "Sunday deep work", palette: { bg: "#F7C6D9", accent: "#E8508A" } },
    { file: "card-steel", title: "Sunday deep work", palette: { bg: "#9FB1C4", accent: "#FF7A1A" } },
    { file: "card-navy-gold", title: "Sunday deep work", palette: { bg: "#1E2A3A", accent: "#F2C14E" } },
    { file: "card-60-char-name", title: LONG_NAME, palette: { bg: "#F7C6D9", accent: "#E8508A" } },
    { file: "card-60-char-word", title: UNBROKEN, palette: { bg: "#9FB1C4", accent: "#FF7A1A" } },
  ].map((card) => ({ ...card, id: `preview-${card.file}-${run}` }));
  check("the long name is the 60-character maximum", LONG_NAME.length === 60);

  for (const card of cards) sockets.push(await goLive(card.id, card.title, card.palette));
  const scheduledCards = [
    { file: "card-scheduled", title: "Sunday deep work", palette: { bg: "#F7C6D9", accent: "#E8508A" }, zone: "America/New_York", minutes: 0 },
    { file: "card-scheduled-long-zone", title: LONG_NAME, palette: { bg: "#1E2A3A", accent: "#F2C14E" }, zone: "Australia/Adelaide", minutes: 0 },
  ].map((card) => ({ ...card, id: `preview-${card.file}-${run}` }));
  for (const card of scheduledCards) card.startsAt = await schedule(card.id, card.title, card.palette, card.zone, card.minutes);
  cards.push(...scheduledCards);
  const scheduledMeta = metaTags(await (await fetch(`${BASE}/s/${scheduledCards[0].id}`)).text());
  const scheduledTitle = `Body double with Hana · ${startLabel(scheduledCards[0].startsAt, "America/New_York", { zone: true })}`;
  check(`a scheduled og:title gives the start in the host's zone (got "${scheduledMeta["og:title"]}")`, scheduledMeta["og:title"] === scheduledTitle);
  check("a scheduled og:image is its own card", scheduledMeta["og:image"] === `${BASE}/api/session/${scheduledCards[0].id}/card.png`);

  const blush = cards[0];
  const html = await (await fetch(`${BASE}/s/${blush.id}`)).text();
  const meta = metaTags(html);
  check(
    `og:title is "Body double with Hana · live now" (got "${meta["og:title"]}")`,
    meta["og:title"] === "Body double with Hana · live now",
  );
  check("og:description names the session", meta["og:description"] === "Sunday deep work · Cuppa, live body doubling");
  check(
    "og:image is the absolute per-session card URL",
    meta["og:image"] === `${BASE}/api/session/${blush.id}/card.png`,
  );
  check("twitter:card is summary_large_image", meta["twitter:card"] === "summary_large_image");
  check("the session page still boots the app", html.includes('<script type="module" src="/app.js">'));

  for (const card of cards) {
    const image = await png(`/api/session/${card.id}/card.png`);
    await writeFile(`${SHOTS}${card.file}.png`, image.bytes);
    check(`${card.file} is 200 image/png`, image.status === 200 && image.type === "image/png");
    const { width, height } = size(image.bytes);
    check(`${card.file} is 1200x630 (got ${width}x${height})`, width === 1200 && height === 630);
    check(`${card.file} is cached briefly`, /max-age=\d+/.test(image.cache ?? ""));
    const stray = await strayMarginPixels(page, image.bytes);
    check(`${card.file} keeps its text inside the margins (${stray} stray pixels)`, stray === 0);
    card.bytes = image.bytes;
  }

  const home = await (await fetch(`${BASE}/`)).text();
  check("without a WhatsApp number, the landing page makes no offer", home.includes("Try it now") && !home.includes("free session"));
  const homeMeta = metaTags(home);
  check("home og:title is the brand line", homeMeta["og:title"] === "Cuppa · Live body doubling");
  check("home og:image is the static brand card", homeMeta["og:image"] === `${BASE}/card.png`);
  const unknownMeta = metaTags(await (await fetch(`${BASE}/s/never-went-live-${run}`)).text());
  check("an unknown session falls back to the brand line", unknownMeta["og:title"] === "Cuppa · Live body doubling");

  const renderedBrand = await png(`/api/session/never-went-live-${run}/card.png`);
  if (process.argv.includes("--write-brand-card")) await writeFile(BRAND_CARD, renderedBrand.bytes);
  const staticCard = await png("/card.png");
  check(
    "the static brand card is served as a 1200x630 PNG",
    staticCard.type === "image/png" && size(staticCard.bytes).width === 1200,
  );
  check(
    "public/card.png matches the renderer's brand card (npm run preview -- --write-brand-card)",
    (await readFile(BRAND_CARD)).equals(renderedBrand.bytes),
  );
  await writeFile(`${SHOTS}card-brand.png`, renderedBrand.bytes);

  const domain = "cuppa.cuppa-dev.workers.dev";
  const shown = [blush, cards[2], cards[3], scheduledCards[0]];
  const bubbles = shown.map((card) =>
    bubble(
      `data:image/png;base64,${card.bytes.toString("base64")}`,
      card === scheduledCards[0] ? scheduledTitle : "Body double with Hana · live now",
      domain,
    ),
  );
  bubbles.push(
    bubble(`data:image/png;base64,${renderedBrand.bytes.toString("base64")}`, "Cuppa · Live body doubling", domain),
  );
  await page.setViewportSize({ width: 1400, height: 300 });
  await page.setContent(`<style>${IMESSAGE_CSS}</style>${bubbles.join("")}`);
  await page.screenshot({ path: `${SHOTS}imessage.png`, fullPage: true });
  console.log(`Saved cards and imessage.png to ${SHOTS}`);
} finally {
  for (const socket of sockets) socket.close();
  await browser.close();
  server?.kill();
}
