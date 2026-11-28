import { readFile, writeFile, mkdir, rm, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const server = await readFile(resolve(root, "worker/server.js"), "utf8");
const [page, style, client] = await Promise.all([
  readFile(resolve(root, "worker/page.html"), "utf8"),
  readFile(resolve(root, "worker/style.css"), "utf8"),
  readFile(resolve(root, "worker/client.js"), "utf8"),
]);
let bundled = server;
for (const [marker, value] of [["/*__PAGE__*/", page], ["/*__STYLE__*/", style], ["/*__CLIENT__*/", client]]) {
  if (!bundled.includes(marker)) throw new Error(`Missing ${marker} in server source`);
  bundled = bundled.replace(marker, JSON.stringify(value));
}
await rm(dist, { recursive: true, force: true });
await mkdir(resolve(dist, "server"), { recursive: true });
await mkdir(resolve(dist, ".openai"), { recursive: true });
await writeFile(resolve(dist, "server/index.js"), bundled);
await copyFile(resolve(root, ".openai/hosting.json"), resolve(dist, ".openai/hosting.json"));
console.log(`Built ${dist}`);
