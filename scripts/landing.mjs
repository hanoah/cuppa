import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { BASE, startServer } from "./server.mjs";

const SHOTS = new URL("../artifacts/", import.meta.url).pathname;
const FICTIONAL_NUMBER = "15555550100";
const SCREENS = [
  { width: 1280, height: 800 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
];

const check = (label, condition, detail = "") => {
  if (!condition) throw new Error(`FAIL: ${label} ${detail}`);
  console.log(`PASS: ${label}`);
};

const audit = (page) =>
  page.evaluate(() => {
    const problems = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw) problems.push(`sideways scroll (${document.documentElement.scrollWidth} > ${vw})`);
    for (const node of document.querySelectorAll("body *")) {
      const r = node.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const name = `${node.tagName.toLowerCase()} "${node.textContent.trim().slice(0, 24)}"`;
      if (r.right > vw + 0.5 || r.left < -0.5) problems.push(`${name} cut off (${Math.round(r.left)}..${Math.round(r.right)})`);
      if (node.matches("a, button, input") && (r.height < 43.5 || r.width < 43.5)) problems.push(`${name} touch target ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const image of document.images) if (image.complete && !image.naturalWidth) problems.push(`broken image ${image.src}`);
    return problems;
  });

const loadImages = (page) =>
  page.evaluate(() =>
    Promise.all(
      [...document.images].map((image) => {
        image.loading = "eager";
        return image.decode().catch(() => {});
      }),
    ),
  );

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

const landing = async (browser, viewport) => {
  const { width, height } = viewport;
  const phone = width < 700;
  const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(BASE);
  const tag = `landing at ${width}px`;

  const headline = await page.locator("h1").textContent();
  check(`${tag}: the headline is the pitch`, /body-doubling room with your name on it/i.test(headline), `got "${headline}"`);
  for (const id of ["pitch", "cta", "try-now"]) {
    const box = await page.getByTestId(id).boundingBox();
    check(`${tag}: ${id} is on the first screen`, box && box.y >= 0 && box.y + box.height <= height, JSON.stringify(box));
  }
  await page.screenshot({ path: `${SHOTS}landing-${width}-first-screen.png` });

  await loadImages(page);
  let problems = await audit(page);
  check(`${tag}: no sideways scroll, nothing cut off, 44px targets, no broken images`, problems.length === 0, problems.join("; "));
  await page.screenshot({ path: `${SHOTS}landing-${width}-full.png`, fullPage: true });

  const before = { colour: await background(page), room: await page.getByTestId("room").getAttribute("src") };
  await page.getByTestId("palette-blush").click();
  const after = { colour: await background(page), room: await page.getByTestId("room").getAttribute("src") };
  check(`${tag}: picking Blush repaints the page`, before.colour !== after.colour && after.colour === "rgb(247, 198, 217)", after.colour);
  check(`${tag}: picking Blush shows the Blush room`, before.room !== after.room && after.room.includes("blush"), after.room);
  for (const id of ["steel", "oat", "custom"]) {
    await page.getByTestId(`palette-${id}`).click();
    await loadImages(page);
    problems = await audit(page);
    check(`${tag}: the ${id} room loads`, problems.length === 0, problems.join("; "));
  }
  await page.screenshot({ path: `${SHOTS}landing-${width}-custom.png` });

  await page.getByTestId("cta").click();
  await page.getByRole("button", { name: "Writing group" }).click();
  check(`${tag}: one question shows at a time`, (await page.locator("[data-question]:visible").count()) === 1);
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "ADHD coaching" }).click();
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByTestId("enquiry-next").click();
  check(`${tag}: an empty handle is refused`, (await page.getByTestId("enquiry-error").textContent()) !== "");
  await page.getByTestId("enquiry-handle").fill("@focus & friends");
  problems = await audit(page);
  check(`${tag}: the last question fits`, problems.length === 0, problems.join("; "));
  await page.screenshot({ path: `${SHOTS}landing-${width}-question.png` });
  await page.getByTestId("enquiry-handle").press("Enter");
  const link = new URL(await page.getByTestId("enquiry-send").getAttribute("href"));
  const message = link.searchParams.get("text");
  check(`${tag}: the form ends in a WhatsApp chat with the founder`, link.origin === "https://wa.me" && link.pathname === `/${FICTIONAL_NUMBER}`, link.href);
  check(
    `${tag}: the message carries the final answers`,
    ["ADHD coaching", "Next week", "@focus & friends"].every((answer) => message.includes(answer)) && !message.includes("Writing group"),
    message,
  );
  problems = await audit(page);
  check(`${tag}: the send step fits`, problems.length === 0, problems.join("; "));
  await page.screenshot({ path: `${SHOTS}landing-${width}-send.png` });

  await page.getByTestId("try-now").click();
  await page.getByTestId("go-live").waitFor();
  check(`${tag}: Try it now opens the go-live form at /host`, new URL(page.url()).pathname === "/host");
  check(`${tag}: no page errors or failed requests`, errors.length === 0, errors.join("; "));
  await page.close();
};

const server = await startServer(["--var", `WHATSAPP_NUMBER:${FICTIONAL_NUMBER}`]);
if (!server) throw new Error("this check needs its own server. Set PORT to a free port.");
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch();
try {
  for (const viewport of SCREENS) await landing(browser, viewport);
  console.log(`\nScreenshots in ${SHOTS}`);
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
