import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium, devices } from "playwright";

const PORT = process.env.PORT ?? "8787";
const BASE = process.env.BASE_URL ?? `http://localhost:${PORT}`;
const RELAY_ONLY = process.env.RELAY_ONLY === "1";

/** Like a phone on mobile data: no direct path, so media must go through the TURN relay. */
const forceRelay = () => {
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(config = {}) {
      super({ ...config, iceTransportPolicy: "relay" });
    }
  };
};
const context = async (options) => {
  const ctx = await browser.newContext(options);
  if (RELAY_ONLY) await ctx.addInitScript(forceRelay);
  return ctx;
};
const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const TIMEOUT = 20_000;
const LOWEST_ID_SO_JOINER_IS_IMPOLITE = "0";
const TITLE = "Sunday deep work";

const isUp = () => fetch(`${BASE}/api/session/ping`).then((r) => r.ok, () => false);

const startServer = async () => {
  if (await isUp()) return null;
  const child = spawn("npx", ["wrangler", "dev", "--port", PORT], { stdio: "ignore" });
  const deadline = Date.now() + 60_000;
  while (!(await isUp())) {
    if (Date.now() > deadline) throw new Error("wrangler dev did not start within 60s");
    await new Promise((r) => setTimeout(r, 500));
  }
  return child;
};

const check = (label, condition) => {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
};

const playing = (page, selector) =>
  page.waitForFunction(
    (sel) => {
      const video = document.querySelector(sel);
      return video instanceof HTMLVideoElement && video.videoWidth > 0 && !video.paused;
    },
    selector,
    { timeout: TIMEOUT },
  );

const audioTracks = (page, selector) =>
  page.evaluate((sel) => document.querySelector(sel).srcObject.getAudioTracks().length, selector);

const inboundAudioEnergy = (page) =>
  page.evaluate(async () => {
    for (const pc of window.__pcs) {
      for (const report of (await pc.getStats()).values()) {
        if (report.type === "inbound-rtp" && report.kind === "audio") return report.totalAudioEnergy ?? 0;
      }
    }
    return -1;
  });

const energyGainOver = async (page, ms) => {
  const before = await inboundAudioEnergy(page);
  await new Promise((r) => setTimeout(r, ms));
  return (await inboundAudioEnergy(page)) - before;
};

const BLUSH_BG = "rgb(247, 198, 217)";
const pageColour = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png` });

const text = (page, testId) => page.getByTestId(testId).textContent();

const helloReply = (sessionId, hello) =>
  new Promise((resolve) => {
    const socket = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${sessionId}/ws`);
    socket.addEventListener("open", () => socket.send(JSON.stringify(hello)));
    socket.addEventListener("message", (event) => {
      resolve(JSON.parse(String(event.data)));
      socket.close();
    });
  });

const appears = (locator) => locator.waitFor({ timeout: TIMEOUT }).then(() => true, () => false);

const framesAdvance = (page, selector) =>
  page.evaluate(async (sel) => {
    const frames = () => document.querySelector(sel)?.getVideoPlaybackQuality().totalVideoFrames ?? 0;
    const before = frames();
    await new Promise((r) => setTimeout(r, 1000));
    return frames() > before;
  }, selector);

const framesAdvanceWithin = async (page, selector, ms) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await framesAdvance(page, selector)) return true;
  }
  return false;
};

const phone = { ...devices["iPhone 13"] };
delete phone.defaultBrowserType;

const server = await startServer();
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

let failed = false;
try {
  const hostContext = await context({ viewport: { width: 1280, height: 800 } });
  const joinerContext = await context(phone);
  await joinerContext.addInitScript(() => {
    window.__pcs = [];
    const NativePC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePC {
      constructor(...args) {
        super(...args);
        window.__pcs.push(this);
      }
    };
    window.__sentKinds = [];
    const addTrack = RTCPeerConnection.prototype.addTrack;
    RTCPeerConnection.prototype.addTrack = function (track, ...streams) {
      window.__sentKinds.push(track.kind);
      return addTrack.call(this, track, ...streams);
    };
  });

  const host = await hostContext.newPage();
  const joiner = await joinerContext.newPage();
  await joiner.addInitScript((id) => sessionStorage.setItem("cuppa.id", id), LOWEST_ID_SO_JOINER_IS_IMPOLITE);
  const errors = [];
  for (const page of [host, joiner]) page.on("pageerror", (error) => errors.push(error.message));

  await joiner.goto(`${BASE}/s/not-started-yet`);
  await joiner.getByTestId("name-input").fill("Ana");
  await joiner.getByTestId("continue").click();
  await joiner.getByText("This session isn't live.").waitFor({ timeout: TIMEOUT });
  check("joiner sees 'not live' for a session that has not started", true);
  check("joiner has no Join button when the session is not live", (await joiner.getByTestId("join").count()) === 0);

  const unnamed = `unnamed-${Date.now()}`;
  for (const [label, title] of [["no", undefined], ["a blank", "   "], ["a 61-character", "x".repeat(61)]]) {
    const reply = await helloReply(unnamed, { type: "hello", id: "h1", name: "Hana", role: "host", title });
    check(`the server refuses to go live with ${label} session name (${reply.message})`, reply.type === "error" && /session name/.test(reply.message));
  }
  const unnamedStatus = await (await fetch(`${BASE}/api/session/${unnamed}`)).json();
  check(`a refused go-live leaves the session not live (${unnamedStatus.phase})`, unnamedStatus.phase === "waiting");

  await host.goto(`${BASE}/host`);
  await host.getByTestId("go-live").click();
  check(
    "the go-live form asks for a session name first",
    (await host.getByTestId("error").textContent()) === "Name your session to go live." &&
      (await host.getByTestId("share-link").count()) === 0,
  );
  await host.getByTestId("title-input").fill(`  ${TITLE} `);
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("palette-custom").click();
  await host.getByTestId("custom-bg").fill("#777777");
  await host.getByTestId("custom-accent").fill("#888888");
  check("an unreadable custom pair shows a warning", /hard to read together/.test(await host.getByTestId("palette-warning").textContent()));
  check("an unreadable custom pair disables Go live", await host.getByTestId("go-live").isDisabled());
  await shot(host, "00-form-unreadable");
  await host.getByTestId("custom-bg").fill("#1e2a3a");
  await host.getByTestId("custom-accent").fill("#f2c14e");
  check("a readable custom pair enables Go live", await host.getByTestId("go-live").isEnabled());
  check(`the form previews the custom background (${await pageColour(host)})`, (await pageColour(host)) === "rgb(30, 42, 58)");
  await shot(host, "00-form-custom");
  await host.getByTestId("palette-blush").click();
  await host.getByTestId("go-live").click();
  await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
  const link = await host.getByTestId("share-link").inputValue();
  check(`host went live and the link appears (${link})`, /\/s\/[\w-]+$/.test(link));
  check("host has a Copy link button", (await host.getByTestId("copy-link").count()) === 1);
  await playing(host, '[data-self="true"] video');
  check("host sees their own preview playing", true);
  await host.getByTestId("session-title").getByText(TITLE, { exact: true }).waitFor({ timeout: TIMEOUT });
  check("host sees their session name as the headline", true);
  await shot(host, "01-host-live");

  await joiner.goto(link);
  await joiner.getByText("Live now.").waitFor({ timeout: TIMEOUT });
  check(`joiner's lobby headline is the session name (${await text(joiner, "session-title")})`, (await text(joiner, "session-title")) === TITLE);
  check(`joiner's lobby names the host and the head count (${await text(joiner, "session-byline")})`, (await text(joiner, "session-byline")) === "with Hana · 1 here");
  check(`joiner's lobby uses the host's Blush palette (${await pageColour(joiner)})`, (await pageColour(joiner)) === BLUSH_BG);
  await shot(joiner, "01-joiner-lobby");
  await joiner.getByTestId("join").click();
  await playing(joiner, '[data-role="host"] video');
  check("joiner sees the host's video playing (videoWidth > 0)", true);
  await joiner.getByTestId("session-byline").getByText("with Hana · 2 here").waitFor({ timeout: TIMEOUT });
  check(`joiner's live headline is the session name (${await text(joiner, "session-title")})`, (await text(joiner, "session-title")) === TITLE);
  check("joiner's live byline counts the host and the joiner", true);
  check(`joiner's live room uses the host's Blush palette (${await pageColour(joiner)})`, (await pageColour(joiner)) === BLUSH_BG);
  check(
    "joiner receives an audio track from the host",
    (await audioTracks(joiner, '[data-role="host"] video')) === 1,
  );
  check("joiner has no host mic or camera controls", (await joiner.getByTestId("host-mic-toggle").count()) === 0);
  check("host's audio is audible to the joiner before muting", (await energyGainOver(joiner, 3000)) > 0);
  await host.getByTestId("host-mic-toggle").click();
  await joiner.locator('[data-role="host"][data-muted="true"]').waitFor({ timeout: TIMEOUT });
  check("joiner sees the host's muted indicator", true);
  check("host's mic button shows it is off", (await host.getByTestId("host-mic-toggle").textContent()) === "Mic off");
  await host.locator('[data-self="true"][data-muted="true"]').waitFor({ timeout: TIMEOUT });
  check("host sees their own muted indicator", true);
  await shot(host, "06-host-muted-host-view");
  await shot(joiner, "06-host-muted-joiner-view");
  await new Promise((r) => setTimeout(r, 1000));
  check("no host audio reaches the joiner while muted", (await energyGainOver(joiner, 3000)) === 0);
  await host.getByTestId("host-mic-toggle").click();
  await joiner.locator('[data-role="host"][data-muted="false"]').waitFor({ timeout: TIMEOUT });
  check("muted indicator clears when the host unmutes", true);
  check("host audio reaches the joiner again after unmuting", (await energyGainOver(joiner, 3000)) > 0);

  await host.getByTestId("host-camera-toggle").click();
  await joiner.locator('[data-role="host"][data-camera="false"]').waitFor({ timeout: TIMEOUT });
  check("joiner sees the host's tile with an initial when the host's camera is off", true);
  check(
    "the host's tile carries the host's initial",
    (await joiner.locator('[data-role="host"]').getAttribute("data-initial")) === "H",
  );
  await host.locator('[data-self="true"][data-camera="false"]').waitFor({ timeout: TIMEOUT });
  await shot(host, "07-host-camera-off-host-view");
  await shot(joiner, "07-host-camera-off-joiner-view");
  await host.getByTestId("host-camera-toggle").click();
  await joiner.locator('[data-role="host"][data-camera="true"]').waitFor({ timeout: TIMEOUT });
  await playing(joiner, '[data-role="host"] video');
  check("host's camera comes back on for the joiner and plays", true);
  const box = await host.getByTestId("host-mic-toggle").boundingBox();
  check("host controls meet the 44px touch target", box.height >= 44 && box.width >= 44);

  await host.locator('[data-tile="Ana"]').waitFor({ timeout: TIMEOUT });
  check("host sees a tile for the joiner", true);
  await shot(joiner, "02-joiner-joined");
  await shot(host, "02-host-sees-joiner");

  await joiner.getByTestId("camera-toggle").click();
  await playing(host, '[data-tile="Ana"] video');
  check("host sees the joiner's tile playing after the joiner turns camera on", true);
  check(
    "host receives no audio from the joiner",
    (await audioTracks(host, '[data-tile="Ana"] video')) === 0,
  );
  const sent = await joiner.evaluate(() => window.__sentKinds);
  check(`joiner's outgoing tracks are video only (${sent.join(",")})`, sent.length > 0 && sent.every((k) => k === "video"));
  await shot(host, "03-camera-on-host-view");
  await shot(joiner, "03-camera-on-joiner-view");

  await joiner.getByTestId("camera-toggle").click();
  await host.locator('[data-tile="Ana"][data-camera="false"]').waitFor({ timeout: TIMEOUT });
  check("host sees the joiner's camera go off", true);

  await host.reload();
  check(
    "host lands back in the same live session after a refresh",
    (await appears(host.getByTestId("share-link"))) && (await host.getByTestId("share-link").inputValue()) === link,
  );
  check("host sees the joiner's tile again after a refresh", await appears(host.locator('[data-tile="Ana"]')));
  check(
    "joiner gets fresh host video within 10s of the host refreshing",
    await framesAdvanceWithin(joiner, '[data-role="host"] video', 10_000),
  );
  check("joiner still sees exactly one host", (await joiner.locator('[data-role="host"]').count()) === 1);
  check(`host keeps the Blush palette after a refresh (${await pageColour(host)})`, (await pageColour(host)) === BLUSH_BG);
  check(`joiner keeps the Blush palette after the host refreshes (${await pageColour(joiner)})`, (await pageColour(joiner)) === BLUSH_BG);
  const joinerStatus = await joiner.getByTestId("session-status").textContent();
  check(`joiner's status shows no error after the host refresh (${joinerStatus})`, joinerStatus === "Joined");
  check(`joiner still sees the session name after the host refresh (${await text(joiner, "session-title")})`, (await text(joiner, "session-title")) === TITLE);
  check(`host sees the same session name after a refresh (${await text(host, "session-title")})`, (await text(host, "session-title")) === TITLE);
  const status = await (await fetch(`${BASE}/api/session/${link.split("/").pop()}`)).json();
  check(
    `session stays live with the same host and name (${status.phase}, ${status.hostName}, ${status.title})`,
    status.phase === "live" && status.hostName === "Hana" && status.title === TITLE,
  );
  await shot(host, "03b-host-after-refresh");
  await shot(joiner, "03b-joiner-after-host-refresh");

  await joiner.reload();
  await joiner.getByTestId("join").click();
  check(
    "joiner who refreshes and joins again sees fresh host video",
    await framesAdvanceWithin(joiner, '[data-role="host"] video', 10_000),
  );
  await joiner.getByTestId("camera-toggle").click();
  check(
    "host gets fresh video from a joiner who refreshed",
    await framesAdvanceWithin(host, '[data-tile="Ana"] video', 10_000),
  );
  check("host sees exactly one tile for the refreshed joiner", (await host.locator('[data-tile="Ana"]').count()) === 1);
  await joiner.getByTestId("camera-toggle").click();

  const denied = await context(phone);
  await denied.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  const blocked = await denied.newPage();
  await blocked.goto(link);
  await blocked.getByTestId("name-input").fill("Ben");
  await blocked.getByTestId("continue").click();
  await blocked.getByTestId("join").waitFor({ timeout: TIMEOUT });
  check(`a late joiner's lobby shows the session name (${await text(blocked, "session-title")})`, (await text(blocked, "session-title")) === TITLE);
  await blocked.getByTestId("join").click();
  await blocked.getByTestId("camera-toggle").click();
  await blocked.getByTestId("camera-help").getByText(/Allow/).waitFor({ timeout: TIMEOUT });
  check("a joiner whose browser blocks the camera is told how to allow it", true);
  await shot(blocked, "04-camera-blocked");
  await host.locator('[data-tile="Ben"]').waitFor({ timeout: TIMEOUT });
  await blocked.getByTestId("leave").click();
  await blocked.getByTestId("session-left").waitFor({ timeout: TIMEOUT });
  check("a joiner who presses Leave sees 'You left the session'", true);
  await host.locator('[data-tile="Ben"]').waitFor({ state: "detached", timeout: TIMEOUT });
  check("the host's roster drops a joiner who leaves", true);
  await denied.close();

  const anaId = await joiner.evaluate(() => sessionStorage.getItem("cuppa.id"));
  const attacker = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${link.split("/").pop()}/ws`);
  const attackerReply = new Promise((resolve) => {
    attacker.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "error") resolve(message.message);
    });
  });
  await new Promise((resolve) => attacker.addEventListener("open", resolve));
  attacker.send(JSON.stringify({ type: "hello", id: "attacker-1", name: "Eve", role: "joiner" }));
  attacker.send(JSON.stringify({ type: "remove", id: anaId }));
  const reply = await attackerReply;
  check(`a joiner's remove request is rejected by the server (${reply})`, /only the host/.test(reply));
  attacker.close();
  check("the joiner they tried to remove is still in the session", (await host.locator('[data-tile="Ana"]').count()) === 1);

  const greyHost = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/grey-${Date.now()}/ws`);
  const greyReply = new Promise((resolve) => greyHost.addEventListener("message", (event) => resolve(JSON.parse(String(event.data)))));
  await new Promise((resolve) => greyHost.addEventListener("open", resolve));
  greyHost.send(JSON.stringify({ type: "hello", id: "grey-host", name: "Gus", role: "host", title: "Grey test", palette: { bg: "#777777", accent: "#888888" } }));
  const grey = await greyReply;
  check(`the server rejects a host going live with an unreadable palette (${grey.message})`, grey.type === "error" && /hard to read/.test(grey.message));
  greyHost.close();

  const removedContext = await browser.newContext(phone);
  const cy = await removedContext.newPage();
  await cy.goto(link);
  await cy.getByTestId("name-input").fill("Cy");
  await cy.getByTestId("continue").click();
  await cy.getByTestId("join").click();
  await host.locator('[data-tile="Cy"]').waitFor({ timeout: TIMEOUT });
  await cy.getByTestId("camera-toggle").click();
  await playing(host, '[data-tile="Cy"] video');
  const cyTile = host.locator('[data-tile="Cy"]');
  await cyTile.hover();
  await cyTile.getByTestId("remove-joiner").click();
  check("one tap on Remove only asks for confirmation", (await host.locator('[data-tile="Cy"]').count()) === 1);
  await shot(host, "06-remove-confirm-host");
  await cyTile.getByTestId("remove-joiner").click();
  await cy.getByTestId("session-removed").waitFor({ timeout: TIMEOUT });
  check("the removed joiner sees 'You were removed from this session'", true);
  check("the removed screen has no Join button", (await cy.getByTestId("join").count()) === 0);
  check(
    "the removed joiner's camera is stopped",
    await cy.evaluate(() => [...document.querySelectorAll("video")].every((v) => !v.srcObject)),
  );
  await host.locator('[data-tile="Cy"]').waitFor({ state: "detached", timeout: TIMEOUT });
  check("the host's roster drops the removed joiner", true);
  check("other joiners stay in the session", (await host.locator('[data-tile="Ana"]').count()) === 1);
  await shot(cy, "06-removed-joiner");
  await shot(host, "06-after-remove-host");

  await cy.reload();
  await cy.getByTestId("join").click();
  await cy.getByTestId("session-removed").waitFor({ timeout: TIMEOUT });
  check("a removed joiner who reloads and presses Join is turned away", true);
  check("the host still has no tile for the removed joiner", (await host.locator('[data-tile="Cy"]').count()) === 0);
  await removedContext.close();

  await host.getByTestId("end-session").click();
  await joiner.getByText("Session over").waitFor({ timeout: TIMEOUT });
  check("joiner sees 'Session over' when the host ends the session", true);
  await host.getByText("Session ended").waitFor({ timeout: TIMEOUT });
  check("host sees 'Session ended'", true);
  await shot(joiner, "05-session-over-joiner");
  await shot(host, "05-session-over-host");

  const late = await joinerContext.newPage();
  await late.goto(link);
  await late.getByText("Session over").waitFor({ timeout: TIMEOUT });
  check("opening the link after the end shows 'Session over' and no Join button", (await late.getByTestId("join").count()) === 0);

  check(`no uncaught page errors (${errors.length})`, errors.length === 0);
  console.log(`\nScreenshots in ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(String(error));
} finally {
  await browser.close();
  server?.kill();
}
process.exit(failed ? 1 : 0);
