import { spawn } from "node:child_process";

const PORT = process.env.PORT ?? "8787";
export const BASE = process.env.BASE_URL ?? `http://localhost:${PORT}`;

const isUp = () => fetch(`${BASE}/api/session/ping`).then((r) => r.ok, () => false);

export const startServer = async (extraArgs = []) => {
  if (await isUp()) return null;
  const child = spawn("npx", ["wrangler", "dev", "--port", PORT, ...extraArgs], { stdio: "ignore" });
  const deadline = Date.now() + 60_000;
  while (!(await isUp())) {
    if (Date.now() > deadline) throw new Error("wrangler dev did not start within 60s");
    await new Promise((r) => setTimeout(r, 500));
  }
  return child;
};
