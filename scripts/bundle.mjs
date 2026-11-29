import { readFile, mkdir, rm, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const server = await readFile(resolve(root, "worker/server.js"), "utf8");
const [page, style, client] = await Promise.all([
  readFile(resolve(root, "worker/page.html"), "utf8"),
  readFile(resolve(root, "worker/style.css"), "utf8"),
  readFile(resolve(root, "worker/client.js"), "utf8"),
]);
const logo = await readFile(resolve(root, "worker/logo.png"));
let bundled = server;
for (const [marker, value] of [["/*__PAGE__*/", page], ["/*__STYLE__*/", style], ["/*__CLIENT__*/", client], ["/*__LOGO__*/", logo.toString("base64")]]) {
  if (!bundled.includes(marker)) throw new Error(`Missing ${marker} in server source`);
  bundled = bundled.replace(marker, JSON.stringify(value));
}
await rm(dist, { recursive: true, force: true });
await mkdir(resolve(dist, "server"), { recursive: true });
await mkdir(resolve(dist, ".openai"), { recursive: true });
await build({
  stdin: { contents: bundled, resolveDir: root, sourcefile: "worker/server.js", loader: "js" },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: resolve(dist, "server/index.js"),
  logLevel: "warning",
});
await copyFile(resolve(root, ".openai/hosting.json"), resolve(dist, ".openai/hosting.json"));
console.log(`Built ${dist}`);
