import { execFileSync } from "node:child_process";
import { BASE, startServer } from "./server.mjs";
import { readSessions } from "./sessions.mjs";

const PALETTE = { bg: "#8EBBDA", accent: "#00A446" };
const TITLE = "Sunday deep work";
const TIMEOUT = 10_000;

const check = (label, condition) => {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const connect = async (sessionId, hello) => {
  const socket = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${sessionId}/ws`);
  const inbox = [];
  socket.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  socket.send(JSON.stringify(hello));
  const until = async (predicate) => {
    const deadline = Date.now() + TIMEOUT;
    while (!inbox.some(predicate)) {
      if (Date.now() > deadline) throw new Error(`no matching message, got ${JSON.stringify(inbox)}`);
      await sleep(50);
    }
  };
  await until((m) => m.type === "roster" || m.type === "error");
  const close = async () => {
    socket.close();
    await sleep(300);
  };
  return { send: (message) => socket.send(JSON.stringify(message)), until, close };
};

const goLive = (sessionId, id = "tracker-host") =>
  connect(sessionId, { type: "hello", id, name: "Hana", role: "host", title: TITLE, palette: PALETTE });
const join = (sessionId, id) => connect(sessionId, { type: "hello", id, name: "Ana", role: "joiner" });

const rowFor = async (sessionId, predicate = () => true) => {
  const deadline = Date.now() + TIMEOUT;
  while (Date.now() < deadline) {
    const row = readSessions({ local: true }).find((r) => r.session_id === sessionId);
    if (row && predicate(row)) return row;
    await sleep(250);
  }
  return readSessions({ local: true }).find((r) => r.session_id === sessionId) ?? null;
};

execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "cuppa-sessions", "--local"], { stdio: "ignore" });
const server = await startServer();
let failed = false;
try {
  const ended = `tracker-ended-${Date.now()}`;
  const before = Date.now();
  const host = await goLive(ended);
  const ana = await join(ended, "tracker-ana");
  await ana.close();
  await host.close();
  const back = await goLive(ended);
  await sleep(1200);
  back.send({ type: "end" });
  await back.until((m) => m.type === "ended");
  const elapsed = (Date.now() - before) / 1000;
  const row = await rowFor(ended);
  console.log(JSON.stringify(row));
  check("an ended session writes one row", row !== null);
  check(`the row has the session name (${row.title})`, row.title === TITLE);
  check(`the row has the host's name (${row.host_name})`, row.host_name === "Hana");
  check(`one unique joiner (${row.unique_joiners})`, row.unique_joiners === 1);
  check(`peak of one joiner (${row.peak_joiners})`, row.peak_joiners === 1);
  check(`duration spans the host refresh, so the start was kept (${row.duration_seconds}s of ${elapsed.toFixed(1)}s)`, row.duration_seconds >= 1 && row.duration_seconds >= Math.floor(elapsed) - 1);
  check(`end reason is 'ended' (${row.end_reason})`, row.end_reason === "ended");
  check(`started_at is a UTC ISO time (${row.started_at})`, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.started_at));
  check(`the place comes from request.cf (${row.city}, ${row.country})`, row.country === null || /^[A-Z0-9]{2}$/.test(row.country));

  const forged = `tracker-forged-${Date.now()}`;
  const forgedSocket = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/session/${forged}/ws`, {
    headers: { "x-cuppa-place": JSON.stringify({ city: "Forged", country: "XX" }) },
  });
  await new Promise((resolve, reject) => {
    forgedSocket.addEventListener("open", resolve);
    forgedSocket.addEventListener("error", reject);
  });
  forgedSocket.send(JSON.stringify({ type: "hello", id: "forger", name: "Fay", role: "host", title: TITLE, palette: PALETTE }));
  await sleep(300);
  forgedSocket.send(JSON.stringify({ type: "end" }));
  const forgedRow = await rowFor(forged);
  check(`a place header sent by the client is ignored (${forgedRow?.city})`, forgedRow !== null && forgedRow.city !== "Forged");

  const abandoned = `tracker-abandoned-${Date.now()}`;
  const host2 = await goLive(abandoned);
  const ben = await join(abandoned, "tracker-ben");
  await sleep(1100);
  await ben.close();
  await host2.close();
  const left = await rowFor(abandoned);
  console.log(JSON.stringify(left));
  check("a session left empty without ending writes a row", left !== null);
  check(`end reason is 'abandoned' (${left.end_reason})`, left.end_reason === "abandoned");
  check(`the abandoned row counts its joiner (${left.unique_joiners}, peak ${left.peak_joiners})`, left.unique_joiners === 1 && left.peak_joiners === 1);

  const resumed = await goLive(abandoned);
  resumed.send({ type: "end" });
  const final = await rowFor(abandoned, (r) => r.end_reason === "ended");
  check(`a host who comes back and ends replaces the abandoned row (${final.end_reason})`, final.end_reason === "ended");
  check(
    `the replaced row keeps the start and the joiner count (${final.started_at}, ${final.unique_joiners})`,
    final.started_at === left.started_at && final.unique_joiners === 1,
  );
  check("still one row for the session", readSessions({ local: true }).filter((r) => r.session_id === abandoned).length === 1);
} catch (error) {
  failed = true;
  console.error(String(error));
} finally {
  server?.kill();
}
process.exit(failed ? 1 : 0);
