import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DATABASE = "cuppa-sessions";
const QUERY = "SELECT * FROM sessions ORDER BY started_at DESC";

const MIGRATE = (local) => `npx wrangler d1 migrations apply ${DATABASE} ${local ? "--local" : "--remote"}`;

export const readSessions = ({ local }) => {
  const result = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", DATABASE, local ? "--local" : "--remote", "--command", QUERY, "--json"],
    { encoding: "utf8" },
  );
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(`wrangler did not return JSON:\n${result.stderr || result.stdout}`);
  }
  if (parsed.error) {
    const detail = [parsed.error.text, ...(parsed.error.notes ?? []).map((note) => note.text)].join("\n");
    const hint = /no such table/.test(detail) ? `\nThe sessions table is missing. Create it with: ${MIGRATE(local)}` : "";
    throw new Error(`${detail}${hint}`);
  }
  return parsed[0].results;
};

const duration = (seconds) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
};

const COLUMNS = [
  ["Started (UTC)", (r) => r.started_at.replace("T", " ").slice(0, 16)],
  ["Session", (r) => r.title],
  ["Host", (r) => r.host_name],
  ["Where", (r) => [r.city, r.region, r.country].filter(Boolean).join(", ") || "unknown"],
  ["Length", (r) => duration(r.duration_seconds)],
  ["Joiners", (r) => String(r.unique_joiners)],
  ["Peak", (r) => String(r.peak_joiners)],
  ["End", (r) => r.end_reason],
];

export const formatSessions = (rows) => {
  if (rows.length === 0) return "No sessions yet.";
  const cells = [COLUMNS.map(([name]) => name), ...rows.map((row) => COLUMNS.map(([, cell]) => cell(row)))];
  const widths = COLUMNS.map((_, i) => Math.max(...cells.map((line) => line[i].length)));
  const line = (values) => values.map((value, i) => value.padEnd(widths[i])).join("  ").trimEnd();
  return [line(cells[0]), line(widths.map((w) => "-".repeat(w))), ...cells.slice(1).map(line)].join("\n");
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const local = process.argv.includes("--local");
  try {
    const rows = readSessions({ local });
    console.log(formatSessions(rows));
    console.log(`\n${rows.length} session${rows.length === 1 ? "" : "s"} (${local ? "local" : "remote"} database)`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
