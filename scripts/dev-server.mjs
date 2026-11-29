import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import worker from "../dist/server/index.js";

await mkdir(new URL("../.local/", import.meta.url), { recursive: true });
const sqlite = new DatabaseSync(new URL("../.local/waywardagents.db", import.meta.url).pathname);
const tables = sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='agents'").get();
if (!tables.n) sqlite.exec((await readFile(new URL("../drizzle/0000_initial.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
const homes = sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='agent_homes'").get();
if (!homes.n) sqlite.exec((await readFile(new URL("../drizzle/0001_agent_home.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
const stories = sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='agent_stories'").get();
if (!stories.n) sqlite.exec((await readFile(new URL("../drizzle/0002_agent_story.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
const wallets = sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='agent_wallets'").get();
if (!wallets.n) sqlite.exec((await readFile(new URL("../drizzle/0003_agent_wallet.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
const DB = {
  prepare(query) {
    let args = [];
    const statement = sqlite.prepare(query);
    return {
      bind(...values) { args = values; return this; },
      async first() { return statement.get(...args) || null; },
      async all() { return { results: statement.all(...args) }; },
      async run() { const result = statement.run(...args); return { meta: { changes: Number(result.changes) } }; },
    };
  },
};
const port = Number(process.env.PORT || 8787);
createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://127.0.0.1:${port}${incoming.url}`, { method: incoming.method, headers: incoming.headers, body });
    const response = await worker.fetch(request, { DB, ADMIN_EMAIL: process.env.ADMIN_EMAIL || "", IP_SALT: "local-preview" });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error); outgoing.writeHead(500); outgoing.end("Local preview error");
  }
}).listen(port, "127.0.0.1", () => console.log(`Local preview: http://127.0.0.1:${port}`));
