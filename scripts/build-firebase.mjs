import { copyFile, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const publicDir = resolve(root, "public");
await rm(publicDir, { recursive: true, force: true });
await mkdir(publicDir, { recursive: true });
await Promise.all([
  copyFile(resolve(root, "worker/page.html"), resolve(publicDir, "index.html")),
  copyFile(resolve(root, "worker/style.css"), resolve(publicDir, "style.css")),
  copyFile(resolve(root, "worker/client.js"), resolve(publicDir, "client.js")),
  copyFile(resolve(root, "worker/logo.png"), resolve(publicDir, "logo.png")),
]);
console.log(`Built ${publicDir}`);
