import { mkdir } from "node:fs/promises";
import { chromium, devices } from "playwright";
import { BASE, startServer } from "./server.mjs";
import { startLabel } from "../shared/schedule.ts";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const TIMEOUT = 20_000;
const TITLE = "Saturday writing sprint";
const HOST_ZONE = "America/New_York";
const JOINER_ZONE = "Europe/London";

const check = (label, condition) => {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
};

const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
const text = (page, testId) => page.getByTestId(testId).textContent();

const playing = (page, selector) =>
  page.waitForFunction(
    (sel) => {
      const video = document.querySelector(sel);
      return video instanceof HTMLVideoElement && video.videoWidth > 0 && !video.paused;
    },
    selector,
    { timeout: TIMEOUT },
  );

const helloReply = (sessionId, hello) =>
  new Promise((resolve) => {
    const socket = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${sessionId}/ws`);
    socket.addEventListener("open", () => socket.send(JSON.stringify(hello)));
    socket.addEventListener("message", (event) => {
      resolve(JSON.parse(String(event.data)));
      socket.close();
    });
  });

const status = async (sessionId) => (await fetch(`${BASE}/api/session/${sessionId}`)).json();

const ogTitle = async (url) =>
  /<meta property="og:title" content="([^"]*)"/.exec(await (await fetch(url)).text())?.[1];

const phone = { ...devices["iPhone 13"], timezoneId: JOINER_ZONE };
delete phone.defaultBrowserType;

const server = await startServer();
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

let failed = false;
try {
  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: HOST_ZONE });
  const host = await hostContext.newPage();
  const errors = [];
  host.on("pageerror", (error) => errors.push(error.message));

  await host.goto(`${BASE}/host`);
  await host.getByTestId("title-input").fill(TITLE);
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("palette-blush").click();
  await host.getByTestId("mode-schedule").click();
  check("choosing Schedule for later shows a start time and a Schedule button", (await host.getByTestId("starts-at-input").isVisible()) && (await text(host, "go-live")) === "Schedule");
  const [min, max] = await host.getByTestId("starts-at-input").evaluate((input) => [input.min, input.max]);
  const days = (Date.parse(max) - Date.parse(min)) / 86_400_000;
  check(`the start time runs from now to 60 days ahead (${min} to ${max})`, Math.round(days) === 60);
  await host.getByTestId("go-live").click();
  check("scheduling without a time asks for one", (await text(host, "error")) === "Pick a start time in the future.");

  const startsAt = await host.evaluate(() => {
    const at = new Date(Date.now() + 2 * 60_000);
    at.setSeconds(0, 0);
    return at.getTime() + 60_000;
  });
  const local = await host.evaluate((ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16), startsAt);
  await host.getByTestId("starts-at-input").fill(local);
  await shot(host, "schedule-form");
  await host.getByTestId("go-live").click();
  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  const link = await host.getByTestId("share-link").inputValue();
  const privateLink = await host.getByTestId("host-link").inputValue();
  const sessionId = /\/s\/([\w-]+)$/.exec(link)?.[1];
  const key = /#host=([\w-]+)$/.exec(privateLink)?.[1];
  check(`scheduling shows the share link right away (${link})`, Boolean(sessionId));
  check("the private host link carries the key in its fragment", privateLink === `${link}#host=${key}` && key.length === 43);
  check("the host key is kept in this browser", (await host.evaluate((id) => localStorage.getItem(`cuppa.hostKey.${id}`), sessionId)) === key);
  check(`the confirmation headline is the session name (${await text(host, "session-title")})`, (await text(host, "session-title")) === TITLE);
  const hostStart = `Starts ${startLabel(startsAt, HOST_ZONE)}`;
  check(`the confirmation gives the start in the host's time (${await text(host, "starts-at")})`, (await text(host, "starts-at")) === hostStart);
  check("the confirmation has both copy buttons", (await host.getByTestId("copy-share-link").count()) === 1 && (await host.getByTestId("copy-host-link").count()) === 1);
  await shot(host, "schedule-confirmation");

  const scheduled = await status(sessionId);
  check(`status reports the schedule (${scheduled.phase}, ${scheduled.hostTimeZone})`, scheduled.phase === "scheduled" && scheduled.startsAt === startsAt && scheduled.hostTimeZone === HOST_ZONE && scheduled.title === TITLE && scheduled.hostName === "Hana");
  check("status never exposes the host key or its hash", !JSON.stringify(scheduled).includes(key) && !("hostKeyHash" in scheduled));
  const og = await ogTitle(link);
  const expectedOg = `Body double with Hana · ${startLabel(startsAt, HOST_ZONE, { zone: true })}`;
  check(`og:title gives the start in the host's zone ("${og}")`, og === expectedOg);
  const again = await fetch(`${BASE}/api/session/${sessionId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: TITLE, hostName: "Mallory", palette: { bg: "#F7C6D9", accent: "#E8508A" }, startsAt, timeZone: HOST_ZONE }),
  });
  check(`scheduling the same session again is refused (HTTP ${again.status})`, again.status === 409);

  const joinerContext = await browser.newContext(phone);
  const joiner = await joinerContext.newPage();
  joiner.on("pageerror", (error) => errors.push(error.message));
  await joiner.goto(link);
  await joiner.getByTestId("name-input").fill("Ana");
  await joiner.getByTestId("continue").click();
  const joinerStart = `Starts ${startLabel(startsAt, JOINER_ZONE)}`;
  await joiner.getByText(joinerStart).waitFor({ timeout: TIMEOUT });
  check(`the early joiner sees the start in their own time zone (${joinerStart})`, true);
  check(`the early joiner sees the session name (${await text(joiner, "session-title")})`, (await text(joiner, "session-title")) === TITLE);
  check(`the early joiner sees the host (${await text(joiner, "session-byline")})`, (await text(joiner, "session-byline")) === "with Hana");
  check(`the early joiner sees how long until it starts (${await text(joiner, "starts-in")})`, /^in [123] minutes?$/.test(await text(joiner, "starts-in")));
  check("the early joiner has no Join button", (await joiner.getByTestId("join").count()) === 0);
  check(`the early lobby uses the scheduled palette (${await joiner.evaluate(() => getComputedStyle(document.body).backgroundColor)})`, (await joiner.evaluate(() => getComputedStyle(document.body).backgroundColor)) === "rgb(247, 198, 217)");
  await shot(joiner, "schedule-joiner-early-375");
  await joiner.evaluate(() => (window.__sameDocument = true));

  const wideContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: JOINER_ZONE });
  const wide = await wideContext.newPage();
  await wide.goto(link);
  await wide.getByTestId("name-input").fill("Ben");
  await wide.getByTestId("continue").click();
  await wide.getByText(joinerStart).waitFor({ timeout: TIMEOUT });
  await shot(wide, "schedule-joiner-early-1280");
  await wide.route(`**/api/session/${sessionId}`, (route) => route.fulfill({ json: { ...scheduled, phase: "missed" } }));
  await wide.getByText("This session didn't happen.").waitFor({ timeout: TIMEOUT });
  check("a missed session tells the joiner it didn't happen, with no Join", (await wide.getByTestId("join").count()) === 0);
  await wideContext.close();

  for (const [label, hostKey] of [["no key", undefined], ["a wrong key", "x".repeat(43)]]) {
    const reply = await helloReply(sessionId, { type: "hello", id: "mallory", name: "Mallory", role: "host", title: "Mine now", palette: { bg: "#F7C6D9", accent: "#E8508A" }, hostKey });
    check(`a host hello with ${label} is refused (${reply.message})`, reply.type === "error" && reply.message === "only the host can start this session");
  }
  const joinEarly = await helloReply(sessionId, { type: "hello", id: "early", name: "Early", role: "joiner" });
  check(`a joiner hello before the start is refused (${joinEarly.message})`, joinEarly.message === "this session hasn't started");
  check("the session is still scheduled after the refusals", (await status(sessionId)).phase === "scheduled");

  const freshContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: HOST_ZONE });
  const fresh = await freshContext.newPage();
  await fresh.goto(privateLink);
  await fresh.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  check(`the private host link opens the host screen and strips the key from the address bar (${fresh.url()})`, fresh.url() === link);
  check("the private host link moves the key into storage", (await fresh.evaluate((id) => localStorage.getItem(`cuppa.hostKey.${id}`), sessionId)) === key);
  check("the host screen has a Go live button", await fresh.getByTestId("go-live").isEnabled());
  await shot(fresh, "schedule-host-pre-live");
  await freshContext.close();

  await host.reload();
  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  check("the host's own browser comes back to the host screen", true);
  await host.getByTestId("go-live").click();
  await host.getByTestId("end-session").waitFor({ timeout: TIMEOUT });
  await playing(host, '[data-self="true"] video');
  check("the host goes live from the scheduled session with their camera on", true);
  const liveStatus = await status(sessionId);
  check(`the live session keeps the scheduled name (${liveStatus.title})`, liveStatus.phase === "live" && liveStatus.title === TITLE);

  await joiner.getByTestId("join").waitFor({ timeout: TIMEOUT });
  check("the waiting joiner gets Join without a reload", await joiner.evaluate(() => window.__sameDocument === true));
  await joiner.getByTestId("join").click();
  await playing(joiner, '[data-role="host"] video');
  check("the joiner sees the host's video", true);
  await host.locator('[data-tile="Ana"]').waitFor({ timeout: TIMEOUT });
  check("the host sees the joiner", true);

  await host.getByTestId("end-session").click();
  await joiner.getByText("Session over").waitFor({ timeout: TIMEOUT });
  check("ending a scheduled session ends it for the joiner", true);
  check(`no page errors (${errors.join("; ")})`, errors.length === 0);
  console.log(`Saved schedule screenshots to ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(error.message);
} finally {
  await browser.close();
  server?.kill();
}
process.exit(failed ? 1 : 0);
