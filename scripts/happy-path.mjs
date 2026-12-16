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

const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png` });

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
    window.__sentKinds = [];
    const addTrack = RTCPeerConnection.prototype.addTrack;
    RTCPeerConnection.prototype.addTrack = function (track, ...streams) {
      window.__sentKinds.push(track.kind);
      return addTrack.call(this, track, ...streams);
    };
  });

  const host = await hostContext.newPage();
  const joiner = await joinerContext.newPage();
  const errors = [];
  for (const page of [host, joiner]) page.on("pageerror", (error) => errors.push(error.message));

  await joiner.goto(`${BASE}/s/not-started-yet`);
  await joiner.getByTestId("name-input").fill("Ana");
  await joiner.getByTestId("continue").click();
  await joiner.getByText("This session isn't live.").waitFor({ timeout: TIMEOUT });
  check("joiner sees 'not live' for a session that has not started", true);
  check("joiner has no Join button when the session is not live", (await joiner.getByTestId("join").count()) === 0);

  await host.goto(BASE);
  await host.getByTestId("name-input").fill("Hana");
  await host.getByTestId("go-live").click();
  await host.getByTestId("share-link").waitFor({ timeout: TIMEOUT });
  const link = await host.getByTestId("share-link").inputValue();
  check(`host went live and the link appears (${link})`, /\/s\/[\w-]+$/.test(link));
  check("host has a Copy link button", (await host.getByTestId("copy-link").count()) === 1);
  await playing(host, '[data-self="true"] video');
  check("host sees their own preview playing", true);
  await shot(host, "01-host-live");

  await joiner.goto(link);
  await joiner.getByText("Hosted by Hana. Live now.").waitFor({ timeout: TIMEOUT });
  check("joiner sees the host's name and that the session is live", true);
  await joiner.getByTestId("join").click();
  await playing(joiner, '[data-role="host"] video');
  check("joiner sees the host's video playing (videoWidth > 0)", true);
  check(
    "joiner receives an audio track from the host",
    (await audioTracks(joiner, '[data-role="host"] video')) === 1,
  );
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

  const denied = await context(phone);
  await denied.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  const blocked = await denied.newPage();
  await blocked.goto(link);
  await blocked.getByTestId("name-input").fill("Ben");
  await blocked.getByTestId("continue").click();
  await blocked.getByTestId("join").click();
  await blocked.getByTestId("camera-toggle").click();
  await blocked.getByTestId("camera-help").getByText(/Allow/).waitFor({ timeout: TIMEOUT });
  check("a joiner whose browser blocks the camera is told how to allow it", true);
  await shot(blocked, "04-camera-blocked");
  await denied.close();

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
