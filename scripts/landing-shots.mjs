import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { BASE, startServer } from "./server.mjs";

const OUT = new URL("../public/landing/", import.meta.url).pathname;
const PHONE = { viewport: { width: 375, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const TITLE = "Sunday deep work";
const ROOMS = ["poster", "blush", "steel", "oat", "custom"];

/** Stand-in camera feeds, all from Unsplash (free licence): desks and hands, no faces. */
const photo = (id) => `https://images.unsplash.com/photo-${id}?w=960&h=600&fit=crop&q=80`;
const HOST = { name: "Maya", feed: photo("1515378791036-0648a3ef77b2") };
const VIEWER = { name: "Sam", feed: photo("1484480974693-6ca0a78fb36b") };
const PEOPLE = [
  { name: "Priya", feed: photo("1434030216411-0b793f4b4173") },
  { name: "Jo", feed: photo("1488190211105-8b0e65b80b4e") },
  { name: "Theo", feed: photo("1486312338219-ce68d2c6f44d") },
  { name: "Ines", feed: photo("1499750310107-5fef28a66643") },
];

const dataUrl = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not fetch ${url}: ${response.status}`);
  return `data:image/jpeg;base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
};

/** The app asks for a camera and gets the photo, so everything else on screen is the real product. */
const person = async (browser, { feed }) => {
  const context = await browser.newContext(PHONE);
  await context.addInitScript((src) => {
    navigator.mediaDevices.getUserMedia = async ({ audio }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: 960, height: 600 });
      const draw = () => canvas.getContext("2d").drawImage(image, 0, 0);
      draw();
      setInterval(draw, 200);
      const stream = canvas.captureStream(5);
      if (audio) stream.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]);
      return stream;
    };
  }, await dataUrl(feed));
  return context.newPage();
};

const server = await startServer();
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const encoder = await browser.newPage();
/** Written at the end: changing public/ makes wrangler dev reload, which drops the live room. */
const images = new Map();

const save = async (name, png) => {
  const webp = await encoder.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.86).split(",")[1];
  }, `data:image/png;base64,${png.toString("base64")}`);
  images.set(`${name}.webp`, Buffer.from(webp, "base64"));
};

/** A square inside the go-live panel, starting just above `locator`, with none of the panel's own border. */
const squareAt = async (locator) => {
  const panel = await locator.page().locator(".panel").boundingBox();
  const { y } = await locator.boundingBox();
  const side = panel.width - 6;
  return { x: panel.x + 3, y: y - 8, width: side, height: side };
};

const join = async (page, link, { name }) => {
  await page.goto(link);
  await page.getByTestId("name-input").fill(name);
  await page.getByTestId("continue").click();
  await page.getByTestId("join").click();
  await page.getByTestId("camera-toggle").click();
};

const allPlaying = (page, count) =>
  page.waitForFunction(
    (expected) => [...document.querySelectorAll(".tile video")].filter((v) => v.videoWidth > 600 && !v.paused).length >= expected,
    count,
    { timeout: 60_000 },
  );

try {
  for (const room of ROOMS) {
    const pages = [];
    const enter = async (who) => {
      const page = await person(browser, who);
      pages.push(page);
      return page;
    };
    const host = await enter(HOST);
    await host.goto(`${BASE}/host`);
    await host.getByTestId("title-input").fill(TITLE);
    await host.getByTestId("name-input").fill(HOST.name);
    await host.getByTestId(`palette-${room}`).click();
    if (room === "poster") await save("step-name", await host.screenshot({ clip: await squareAt(host.getByText("What's your session called?")), fullPage: true }));
    await host.getByTestId("go-live").click();
    await host.getByTestId("share-link").waitFor();
    const link = await host.getByTestId("share-link").inputValue();
    const viewer = await enter(VIEWER);
    if (room === "poster") {
      await viewer.goto(link);
      await viewer.getByTestId("name-input").fill(VIEWER.name);
      await viewer.getByTestId("continue").click();
      await viewer.getByTestId("join").waitFor();
      await save("step-join", await viewer.screenshot({ clip: { x: 0, y: 0, width: 360, height: 360 } }));
      await viewer.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      const card = await fetch(`${BASE}/api/session/${link.split("/").pop()}/card.png`);
      await save("step-share", Buffer.from(await card.arrayBuffer()));
    }
    for (const who of PEOPLE) await join(await enter(who), link, who);
    await join(viewer, link, VIEWER);
    await allPlaying(viewer, [HOST, VIEWER, ...PEOPLE].length);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await save(`room-${room}`, await viewer.screenshot());
    for (const page of pages) await page.context().close();
  }
  for (const [file, bytes] of images) {
    await writeFile(`${OUT}${file}`, bytes);
    console.log(`${file} ${Math.round(bytes.length / 1024)}KB`);
  }
} finally {
  await browser.close();
  server?.kill();
}
