import { mkdir } from "node:fs/promises";
import { chromium, devices } from "playwright";
import { BASE, startServer } from "./server.mjs";
import { startLabel } from "../shared/schedule.ts";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const TIMEOUT = 20_000;
const TITLE = "Saturday writing sprint";
const EDITED = "Sunday reading hour";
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

const changeSchedule = (sessionId, method, body) =>
  fetch(`${BASE}/api/session/${sessionId}/schedule`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const localInput = (page, ms) =>
  page.evaluate((at) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16), ms);

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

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

  await host.goto(BASE);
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

  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  check(`the host sees how long until it starts (${await text(host, "starts-in")})`, /^in [123] minutes?$/.test(await text(host, "starts-in")));
  check("the host screen has Edit and Cancel session", (await host.getByTestId("edit-session").isVisible()) && (await host.getByTestId("cancel-session").isVisible()));
  await shot(host, "edit-host-pre-live");
  await host.getByTestId("edit-session").click();
  check("Edit opens the form filled in with the session name", (await host.getByTestId("title-input").inputValue()) === TITLE);
  check("Edit opens the form on the session's palette", (await host.getByTestId("palette-blush").getAttribute("aria-pressed")) === "true");
  check("Edit opens the form on the session's start time", (await host.getByTestId("starts-at-input").inputValue()) === local);
  await shot(host, "edit-form");
  await host.getByTestId("back").click();
  check("Back returns to the host screen unchanged", (await text(host, "session-title")) === TITLE);
  await host.getByTestId("edit-session").click();
  const editedAt = startsAt + 60 * 60_000;
  await host.getByTestId("title-input").fill(EDITED);
  await host.getByTestId("starts-at-input").fill(await localInput(host, editedAt));
  await host.getByTestId("palette-oat").click();
  await host.getByTestId("save-edit").click();
  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  check(`saving shows the new name to the host (${await text(host, "session-title")})`, (await text(host, "session-title")) === EDITED);
  check(`saving shows the new start to the host (${await text(host, "starts-at")})`, (await text(host, "starts-at")) === `Starts ${startLabel(editedAt, HOST_ZONE)}`);
  check("the share link stays the same after an edit", (await host.getByTestId("share-link").inputValue()) === link);

  await joiner.getByTestId("session-title").getByText(EDITED).waitFor({ timeout: TIMEOUT });
  check("the waiting joiner sees the new name without a reload", await joiner.evaluate(() => window.__sameDocument === true));
  check(`the waiting joiner sees the new start in their zone (${await text(joiner, "session-status")})`, (await text(joiner, "session-status")) === `Starts ${startLabel(editedAt, JOINER_ZONE)}`);
  await joiner.waitForFunction(() => getComputedStyle(document.body).backgroundColor === "rgb(230, 222, 203)", null, { timeout: TIMEOUT });
  check("the waiting joiner sees the new colours", true);
  const editedOg = await ogTitle(link);
  check(`og:title has the new start ("${editedOg}")`, editedOg === `Body double with Hana · ${startLabel(editedAt, HOST_ZONE, { zone: true })}`);
  const description = /<meta property="og:description" content="([^"]*)"/.exec(await (await fetch(link)).text())?.[1];
  check(`og:description has the new name ("${description}")`, description?.startsWith(EDITED));

  const change = { title: "Mine now", startsAt: editedAt, timeZone: HOST_ZONE, palette: { bg: "#F7C6D9", accent: "#E8508A" } };
  for (const [label, body] of [["no key", change], ["a wrong key", { ...change, hostKey: "x".repeat(43) }]]) {
    for (const method of ["PATCH", "DELETE"]) {
      const reply = await changeSchedule(sessionId, method, body);
      check(`${method} with ${label} is refused (HTTP ${reply.status})`, reply.status === 403);
    }
  }
  const pastEdit = await changeSchedule(sessionId, "PATCH", { ...change, hostKey: key, startsAt: Date.now() - 60_000 });
  check(`an edit to a past time is refused (HTTP ${pastEdit.status})`, pastEdit.status === 400);
  check("the session keeps its edited name after the refusals", (await status(sessionId)).title === EDITED);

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
  check(`the live session keeps the edited name (${liveStatus.title})`, liveStatus.phase === "live" && liveStatus.title === EDITED);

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
  for (const method of ["PATCH", "DELETE"]) {
    const reply = await changeSchedule(sessionId, method, { ...change, hostKey: key });
    check(`${method} on an ended session is refused (HTTP ${reply.status})`, reply.status === 409);
  }

  const cancelId = `cancel-${Date.now()}`;
  const scheduledReply = await fetch(`${BASE}/api/session/${cancelId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: TITLE, hostName: "Hana", palette: { bg: "#F7C6D9", accent: "#E8508A" }, startsAt: Date.now() + 2 * 86_400_000, timeZone: HOST_ZONE }),
  });
  const { hostKey: cancelKey } = await scheduledReply.json();
  const cancelLink = `${BASE}/s/${cancelId}`;
  const narrowContext = await browser.newContext({ ...phone, viewport: { width: 375, height: 667 } });
  const narrow = await narrowContext.newPage();
  narrow.on("pageerror", (error) => errors.push(error.message));
  await narrow.goto(cancelLink);
  await narrow.getByTestId("name-input").fill("Ana");
  await narrow.getByTestId("continue").click();
  await narrow.getByTestId("starts-in").getByText("in 2 days").waitFor({ timeout: TIMEOUT });
  await narrow.evaluate(() => (window.__sameDocument = true));

  await host.goto(`${cancelLink}#host=${cancelKey}`);
  await host.getByTestId("pre-live").waitFor({ timeout: TIMEOUT });
  check(`the host sees a session two days out as "in 2 days" (${await text(host, "starts-in")})`, (await text(host, "starts-in")) === "in 2 days");
  await host.getByTestId("cancel-session").click();
  check("Cancel session asks first", (await text(host, "cancel-confirm")).includes("Cancel this session? Anyone with the link will see it was cancelled."));
  await shot(host, "cancel-confirm");
  await host.getByTestId("keep-session").click();
  check("Keep it leaves the session scheduled", (await host.getByTestId("cancel-session").isVisible()) && (await status(cancelId)).phase === "scheduled");
  await host.getByTestId("cancel-session").click();
  await host.getByTestId("confirm-cancel").click();
  await host.getByText("This session was cancelled.").waitFor({ timeout: TIMEOUT });
  check("the host sees the session was cancelled", (await text(host, "session-title")) === TITLE);
  await shot(host, "cancel-host-cancelled");

  await narrow.getByText("This session was cancelled.").waitFor({ timeout: TIMEOUT });
  check("the waiting joiner sees the cancellation without a reload", await narrow.evaluate(() => window.__sameDocument === true));
  check("a cancelled session has no Join and no countdown", (await narrow.getByTestId("join").count()) === 0 && !(await narrow.getByTestId("starts-in").isVisible()));
  check(`the cancelled lobby keeps the session's colours (${await background(narrow)})`, (await background(narrow)) === "rgb(247, 198, 217)");
  await shot(narrow, "cancel-joiner-375");
  await narrowContext.close();

  const cancelledStatus = await status(cancelId);
  check(`status reports cancelled with the name, host and palette (${cancelledStatus.phase})`, cancelledStatus.phase === "cancelled" && cancelledStatus.title === TITLE && cancelledStatus.hostName === "Hana" && cancelledStatus.palette !== null);
  const again2 = await changeSchedule(cancelId, "DELETE", { hostKey: cancelKey });
  check(`cancelling twice is fine (HTTP ${again2.status})`, again2.status === 200);
  const editCancelled = await changeSchedule(cancelId, "PATCH", { ...change, hostKey: cancelKey });
  check(`editing a cancelled session is refused (HTTP ${editCancelled.status})`, editCancelled.status === 409);
  const liveAfterCancel = await helloReply(cancelId, { type: "hello", id: "hana", name: "Hana", role: "host", title: TITLE, palette: { bg: "#F7C6D9", accent: "#E8508A" }, hostKey: cancelKey });
  check(`going live on a cancelled session is refused (${liveAfterCancel.message})`, liveAfterCancel.message === "this session was cancelled");
  const cancelledOg = await ogTitle(cancelLink);
  check(`a cancelled session unfurls as the brand card ("${cancelledOg}")`, cancelledOg === "Cuppa · Live body doubling");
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
