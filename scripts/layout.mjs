import { mkdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";
import { BASE, startServer } from "./server.mjs";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const CSS = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
const TIMEOUT = 20_000;
const WIDTHS = [1280, 375, 320];
const LONG_TITLE = "Sunday deep work sprint with the Thursday night writing crew";

const check = (label, condition, detail = "") => {
  if (!condition) throw new Error(`FAIL: ${label} ${detail}`);
  console.log(`PASS: ${label}`);
};

const tilesBundle = (
  await build({
    entryPoints: [new URL("../client/tiles.ts", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "tilesModule",
  })
).outputFiles[0].text;

const harness = async (browser, width) => {
  const page = await browser.newPage({ viewport: { width, height: width > 600 ? 800 : 640 } });
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><main id="app"></main>');
  await page.addStyleTag({ content: CSS });
  await page.addScriptTag({ content: tilesBundle });
  await page.evaluate(() => {
    const people = (count) =>
      Array.from({ length: count }, (_, i) => ({
        id: `m${i}`,
        name: i % 7 === 0 ? `A fairly long member name ${i}` : `Member ${i}`,
        role: "joiner",
        camera: i >= 60,
      }));
    const host = { id: "host", name: "Hana", role: "host", camera: true };
    const fakeStream = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 120;
      canvas.getContext("2d").fillRect(0, 0, 160, 120);
      return canvas.captureStream(1);
    };
    const tiles = new tilesModule.Tiles("m1");
    document.getElementById("app").append(tiles.root);
    window.__tiles = { tiles, people, host };
    tiles.update([host, ...people(100)]);
    tiles.setStream("host", fakeStream());
    for (let i = 60; i < 100; i++) tiles.setStream(`m${i}`, fakeStream());
  });
  return page;
};

const rect = (page, selector) =>
  page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
  }, selector);

const memberSpread = (page) =>
  page.evaluate(() => {
    const rects = [...document.querySelectorAll('.people [data-role="joiner"]')].map((t) => t.getBoundingClientRect());
    const spread = (values) => Math.max(...values) - Math.min(...values);
    return Math.max(spread(rects.map((r) => r.width)), spread(rects.map((r) => r.height)));
  });

const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const hundredMembers = async (browser) => {
  for (const width of WIDTHS) {
    const page = await harness(browser, width);
    const tag = `100 members at ${width}px`;
    check(
      `${tag}: renders 100 member tiles and the host`,
      (await page.locator('[data-role="joiner"]').count()) === 100 && (await page.locator('[data-role="host"]').count()) === 1,
    );
    check(`${tag}: no horizontal overflow`, (await overflow(page)) <= 0);
    const hostBefore = await rect(page, '[data-role="host"]');
    const spread = await memberSpread(page);
    check(`${tag}: every member tile is the same size`, spread < 1, `${spread}px apart`);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolled = await page.evaluate(() => window.scrollY);
    check(`${tag}: page scrolls`, scrolled > 1000, String(scrolled));
    const hostAfter = await rect(page, '[data-role="host"]');
    const viewport = page.viewportSize();
    check(
      `${tag}: host stays fully in view after scrolling to the bottom`,
      hostAfter.top >= 0 && hostAfter.bottom <= viewport.height && hostAfter.left >= 0 && hostAfter.right <= viewport.width,
      JSON.stringify(hostAfter),
    );
    check(
      `${tag}: host tile keeps its size while scrolling`,
      Math.abs(hostAfter.width - hostBefore.width) < 0.5 && Math.abs(hostAfter.height - hostBefore.height) < 0.5,
    );
    check(`${tag}: no horizontal overflow at the bottom`, (await overflow(page)) <= 0);

    await page.evaluate(() => {
      const { tiles, people, host } = window.__tiles;
      tiles.update([host, ...people(100).filter((p) => !/^m[3-7]$/.test(p.id))]);
    });
    check(`${tag}: tiles keep their size when people leave`, (await memberSpread(page)) < 1);
    await page.evaluate(() => {
      const { tiles, people, host } = window.__tiles;
      tiles.update([host, ...people(100)]);
    });
    check(`${tag}: tiles keep their size when people rejoin`, (await memberSpread(page)) < 1);
    check(`${tag}: no horizontal overflow after churn`, (await overflow(page)) <= 0);
    await page.screenshot({ path: `${SHOTS}layout-100-members-${width === 1280 ? "desktop" : width}.png` });
    await page.close();
  }
};

const audit = (page) =>
  page.evaluate(() => {
    const problems = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw) problems.push(`sideways scroll (${document.documentElement.scrollWidth} > ${vw})`);
    for (const node of document.querySelectorAll("main *")) {
      const r = node.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const name = `${node.tagName.toLowerCase()}${node.dataset.testid ? `[${node.dataset.testid}]` : ""}`;
      if (r.right > vw + 0.5 || r.left < -0.5) problems.push(`${name} cut off (${Math.round(r.left)}..${Math.round(r.right)})`);
      if (node.matches("button, input") && (r.height < 43.5 || r.width < 43.5)) problems.push(`${name} touch target ${Math.round(r.width)}x${Math.round(r.height)}`);
      if (node.matches(".label") && parseFloat(getComputedStyle(node).fontSize) < 14) problems.push(`${name} name under 14px`);
      if (node.matches(".title") && node.scrollWidth > node.clientWidth + 0.5) problems.push("session name cut off sideways");
      if (node.matches(".label") && node.textContent.length <= 10 && node.scrollWidth > node.clientWidth + 1) problems.push(`short name "${node.textContent}" cut off`);
    }
    return problems;
  });

const screen = async (page, width, name) => {
  const problems = await audit(page);
  check(`${name} at ${width}px: no sideways scroll, nothing cut off, 44px targets, names 14px+`, problems.length === 0, problems.join("; "));
  if (width === 320) await page.screenshot({ path: `${SHOTS}layout-320-${name.replaceAll(" ", "-")}.png` });
};

const smallScreens = async (browser, width) => {
  const options = { viewport: { width, height: 568 }, hasTouch: true, isMobile: true };
  const hostCtx = await browser.newContext(options);
  const joinerCtx = await browser.newContext(options);
  const host = await hostCtx.newPage();
  const joiner = await joinerCtx.newPage();

  await joiner.goto(`${BASE}/s/layout-not-started`);
  await screen(joiner, width, "name entry");
  await joiner.getByTestId("name-input").fill("Ana");
  await joiner.getByTestId("continue").click();
  await joiner.getByText("This session isn't live.").waitFor({ timeout: TIMEOUT });
  await screen(joiner, width, "lobby not live");

  const scheduledId = `layout-scheduled-${width}-${Date.now()}`;
  const scheduled = await fetch(`${BASE}/api/session/${scheduledId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: LONG_TITLE,
      hostName: "Hana",
      palette: { bg: "#8EBBDA", accent: "#00A446" },
      startsAt: Date.now() + 2 * 86_400_000,
      timeZone: "America/New_York",
    }),
  });
  const { hostKey } = await scheduled.json();
  await joiner.goto(`${BASE}/s/${scheduledId}`);
  await joiner.getByTestId("starts-in").getByText("in 2 days").waitFor({ timeout: TIMEOUT });
  await screen(joiner, width, "lobby scheduled");
  await host.goto(`${BASE}/s/${scheduledId}#host=${hostKey}`);
  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  await screen(host, width, "host pre-live");
  await host.getByTestId("edit-session").click();
  await screen(host, width, "host edit");
  await host.getByTestId("back").click();
  await host.getByTestId("cancel-session").click();
  await screen(host, width, "host cancel confirm");
  await host.getByTestId("confirm-cancel").click();
  await host.getByText("This session was cancelled.").waitFor({ timeout: TIMEOUT });
  await screen(host, width, "host cancelled");
  await joiner.getByText("This session was cancelled.").waitFor({ timeout: TIMEOUT });
  await screen(joiner, width, "lobby cancelled");

  await host.goto(BASE);
  await screen(host, width, "host start");
  await host.getByTestId("palette-custom").click();
  await screen(host, width, "host start custom");
  await host.getByTestId("custom-bg").fill("#777777");
  await host.getByTestId("custom-accent").fill("#888888");
  await screen(host, width, "host start unreadable");
  await host.getByTestId("palette-poster").click();
  await host.getByTestId("mode-schedule").click();
  await screen(host, width, "host start schedule");
  await host.getByTestId("mode-now").click();
  await host.getByTestId("title-input").fill(LONG_TITLE);
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("go-live").click();
  await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
  const link = await host.getByTestId("share-link").inputValue();

  await joiner.goto(link);
  await joiner.getByText("Live now.").waitFor({ timeout: TIMEOUT });
  await screen(joiner, width, "lobby live");
  await joiner.getByTestId("join").click();
  await host.locator('[data-tile="Ana"]').waitFor({ timeout: TIMEOUT });
  await joiner.locator('[data-role="host"]').waitFor({ timeout: TIMEOUT });
  await screen(host, width, "live host");
  await screen(joiner, width, "live joiner");

  const denied = await browser.newContext(options);
  await denied.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  const blocked = await denied.newPage();
  await blocked.goto(link);
  await blocked.getByTestId("name-input").fill("Ben");
  await blocked.getByTestId("continue").click();
  await blocked.getByTestId("join").click();
  await blocked.getByTestId("camera-toggle").click();
  await blocked.getByTestId("camera-help").getByText(/Allow/).waitFor({ timeout: TIMEOUT });
  await screen(blocked, width, "camera blocked");
  await denied.close();

  await host.getByTestId("end-session").click();
  await joiner.getByText("Session over").waitFor({ timeout: TIMEOUT });
  await screen(joiner, width, "session over");
  await host.getByText("Session ended").waitFor({ timeout: TIMEOUT });
  await screen(host, width, "host session ended");
  await hostCtx.close();
  await joinerCtx.close();
};

const PALETTES = [
  { id: "poster", bg: "rgb(142, 187, 218)" },
  { id: "blush", bg: "rgb(247, 198, 217)" },
  { id: "steel", bg: "rgb(159, 177, 196)" },
  { id: "oat", bg: "rgb(230, 222, 203)" },
  { id: "custom", bg: "rgb(30, 42, 58)" },
];

const palettes = async (browser) => {
  for (const { id, bg } of PALETTES) {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const joinerCtx = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
    const host = await hostCtx.newPage();
    const joiner = await joinerCtx.newPage();
    await host.goto(BASE);
    await host.getByTestId("name-input").fill("Hana");
    await host.getByTestId("title-input").fill("Sunday deep work");
    await host.getByTestId(`palette-${id}`).click();
    await host.getByTestId("go-live").click();
    await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
    await joiner.goto(await host.getByTestId("share-link").inputValue());
    await joiner.getByTestId("name-input").fill("Ana");
    await joiner.getByTestId("continue").click();
    await joiner.getByTestId("join").click();
    await host.locator('[data-tile="Ana"]').waitFor({ timeout: TIMEOUT });
    await joiner.locator('[data-role="host"]').waitFor({ timeout: TIMEOUT });
    for (const [page, role, width] of [[host, "host", 1280], [joiner, "joiner", 375]]) {
      const colour = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      check(`${id} palette: ${role} at ${width}px shows the host's background (${colour})`, colour === bg);
      await page.screenshot({ path: `${SHOTS}palette-${id}-${role}-${width}.png` });
    }
    await hostCtx.close();
    await joinerCtx.close();
  }
};

const CROWD = 99;
const PHONE = 700;
const STRIP_BUTTONS = {
  host: ["copy-link", "host-camera-toggle", "host-mic-toggle", "end-session"],
  joiner: ["camera-toggle", "leave"],
};

/** Pads every roster the page receives with fake joiners, so the real live views render a full room. */
const addCrowd = (page) =>
  page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const message = JSON.parse(raw);
      if (message.type === "signal" && message.to.startsWith("crowd-")) return;
      server.send(raw);
    });
    server.onMessage((raw) => {
      const message = JSON.parse(raw);
      if (message.type === "roster") {
        for (let i = 0; i < CROWD; i++) {
          const name = i % 7 === 0 ? `A fairly long member name ${i}` : `Member ${i}`;
          message.joiners.push({ id: `crowd-${i}`, name, role: "joiner", camera: false, muted: false });
        }
      }
      ws.send(JSON.stringify(message));
    });
  });

const stageProblems = (page, buttons) =>
  page.evaluate(
    ({ buttons, phone }) => {
      const problems = [];
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
      const inView = (name, r) => {
        if (!r) return problems.push(`${name} missing`);
        if (r.top < -0.5 || r.left < -0.5 || r.bottom > vh + 0.5 || r.right > vw + 0.5) {
          problems.push(`${name} out of view (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`);
        }
      };
      if (document.documentElement.scrollWidth > vw) problems.push(`sideways scroll (${document.documentElement.scrollWidth} > ${vw})`);
      const host = box('[data-role="host"]');
      inView("host video", host);
      inView("strip", box('[data-testid="strip"]'));
      if (host && vw <= phone && host.width < vw * 0.85) problems.push(`host video ${Math.round(host.width)}px wide, under 85% of ${vw}px`);
      const own = box('[data-self="true"]');
      const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      if (own && host && own !== host && document.querySelector('[data-self="true"]').dataset.role !== "host" && overlaps(own, host)) {
        problems.push("own camera overlaps the host video");
      }
      for (const id of buttons) {
        const r = box(`[data-testid="${id}"]`);
        inView(id, r);
        if (r && r.height < 43.5) problems.push(`${id} ${Math.round(r.height)}px tall`);
      }
      return problems;
    },
    { buttons, phone: PHONE },
  );

const removeShown = (tile) =>
  tile.getByTestId("remove-joiner").evaluate((button) => {
    const style = getComputedStyle(button);
    return style.opacity !== "0" && style.visibility !== "hidden" && style.pointerEvents !== "none";
  });

const liveRoom = async (browser, width) => {
  const phone = width <= PHONE;
  const options = phone
    ? { viewport: { width, height: width < 375 ? 568 : 667 }, hasTouch: true, isMobile: true }
    : { viewport: { width, height: 800 } };
  const hostCtx = await browser.newContext(options);
  const joinerCtx = await browser.newContext(options);
  const host = await hostCtx.newPage();
  const joiner = await joinerCtx.newPage();
  await addCrowd(host);
  await addCrowd(joiner);

  await host.goto(BASE);
  await host.getByTestId("title-input").fill(LONG_TITLE);
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("go-live").click();
  await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
  await joiner.goto(await host.getByTestId("share-link").inputValue());
  await joiner.getByTestId("name-input").fill("Ana");
  await joiner.getByTestId("continue").click();
  await joiner.getByTestId("join").click();
  await host.locator('[data-tile="Ana"]').waitFor({ timeout: TIMEOUT });
  await joiner.locator('[data-role="host"]').waitFor({ timeout: TIMEOUT });

  for (const [role, page] of [["host", host], ["joiner", joiner]]) {
    const tag = `${role} live view with ${CROWD + 1} members at ${width}px`;
    const title = await page.getByTestId("session-title").textContent();
    check(`${tag}: headline is the full 60-character session name`, title === LONG_TITLE, title);
    const sizes = await page.evaluate(() => ({
      title: parseFloat(getComputedStyle(document.querySelector(".title")).fontSize),
      mark: parseFloat(getComputedStyle(document.querySelector(".mark")).fontSize),
    }));
    check(`${tag}: session name (${sizes.title}px) is bigger than the Cuppa mark (${sizes.mark}px)`, sizes.title >= 28 && sizes.mark <= 16);
    check(`${tag}: renders the crowd`, (await page.locator('[data-role="joiner"]').count()) === CROWD + 1);
    const cutNames = await page.evaluate(() =>
      [...document.querySelectorAll('[data-role="joiner"] .label')]
        .filter((label) => label.textContent.length <= 10 && label.scrollWidth > label.clientWidth + 1)
        .map((label) => label.textContent),
    );
    check(`${tag}: short names like "Member 12" are not cut off`, cutNames.length === 0, `${cutNames.length} cut, e.g. ${cutNames.slice(0, 3).join(", ")}`);
    await page.mouse.move(0, 0);
    let problems = await stageProblems(page, STRIP_BUTTONS[role]);
    check(`${tag}, top: host, strip and its buttons in view, own camera clear of the host, no sideways scroll`, problems.length === 0, problems.join("; "));
    await page.screenshot({ path: `${SHOTS}live-${role}-${width}-top.png` });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    check(`${tag}: page scrolls`, (await page.evaluate(() => window.scrollY)) > 500);
    problems = await stageProblems(page, STRIP_BUTTONS[role]);
    check(`${tag}, scrolled to the bottom: host, strip and its buttons in view, own camera clear of the host, no sideways scroll`, problems.length === 0, problems.join("; "));
    await page.screenshot({ path: `${SHOTS}live-${role}-${width}-scrolled.png` });
  }

  const ana = host.locator('[data-tile="Ana"]');
  await host.evaluate(() => window.scrollTo(0, 0));
  if (phone) {
    check(`Remove hidden before a tap at ${width}px`, !(await removeShown(ana)));
    await ana.tap({ position: { x: 12, y: 12 } });
    check(`Remove shown after tapping the tile at ${width}px`, await removeShown(ana));
    check(`tapping the tile does not remove anyone at ${width}px`, (await host.locator('[data-tile="Ana"]').count()) === 1);
  } else {
    await host.mouse.move(0, 0);
    check(`Remove hidden before hover at ${width}px`, !(await removeShown(ana)));
    await ana.hover({ position: { x: 12, y: 12 } });
    check(`Remove shown on hover at ${width}px`, await removeShown(ana));
    await host.mouse.move(0, 0);
    check(`Remove hidden again after the pointer leaves at ${width}px`, !(await removeShown(ana)));
    await ana.getByTestId("remove-joiner").focus();
    check(`Remove shown when it has keyboard focus at ${width}px`, await removeShown(ana));
  }
  await hostCtx.close();
  await joinerCtx.close();
};

const server = await startServer();
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
let failed = false;
try {
  for (const width of WIDTHS) await liveRoom(browser, width);
  await hundredMembers(browser);
  for (const width of [375, 320]) await smallScreens(browser, width);
  await palettes(browser);
  console.log(`\nScreenshots in ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(String(error));
} finally {
  await browser.close();
  server?.kill();
}
process.exit(failed ? 1 : 0);
