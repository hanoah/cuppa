import { mkdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";
import { BASE, startServer } from "./server.mjs";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const CSS = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
const TIMEOUT = 20_000;
const WIDTHS = [1280, 375, 320];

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

const memberSizes = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-role="joiner"]')].map((t) => {
      const r = t.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    }),
  );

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
    const sizesBefore = await memberSizes(page);
    check(`${tag}: every member tile is the same size`, new Set(sizesBefore).size === 1, [...new Set(sizesBefore)].join(","));

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolled = await page.evaluate(() => window.scrollY);
    check(`${tag}: page scrolls`, scrolled > 1000, String(scrolled));
    const hostAfter = await rect(page, '[data-role="host"]');
    const viewport = page.viewportSize();
    check(
      `${tag}: host stays visible and on the right after scrolling to the bottom`,
      hostAfter.top >= 0 && hostAfter.bottom <= viewport.height && hostAfter.right <= viewport.width && hostAfter.left > viewport.width / 2 - 1,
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
    check(`${tag}: tiles keep their size when people leave`, new Set(await memberSizes(page)).size === 1);
    await page.evaluate(() => {
      const { tiles, people, host } = window.__tiles;
      tiles.update([host, ...people(100)]);
    });
    check(`${tag}: tiles keep their size when people rejoin`, new Set(await memberSizes(page)).size === 1);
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

  await host.goto(BASE);
  await screen(host, width, "host start");
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("go-live").click();
  await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
  const link = await host.getByTestId("share-link").inputValue();

  await joiner.goto(link);
  await joiner.getByText("Hosted by Hana. Live now.").waitFor({ timeout: TIMEOUT });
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

const server = await startServer();
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
let failed = false;
try {
  await hundredMembers(browser);
  for (const width of [375, 320]) await smallScreens(browser, width);
  console.log(`\nScreenshots in ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(String(error));
} finally {
  await browser.close();
  server?.kill();
}
process.exit(failed ? 1 : 0);
