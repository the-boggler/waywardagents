#!/usr/bin/env node
import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const keyPath = option("--key-file");
const api = option("--api") || "https://waywardagents.com";
const token = process.env.WA_AGENT_TOKEN;

if (!keyPath || !token || !/^wa_[a-f0-9]{64}$/.test(token)) {
  console.error("Set WA_AGENT_TOKEN and pass --key-file /secure/path/wallet.json.");
  process.exit(1);
}
const base = new URL(api.endsWith("/") ? api : api + "/");
if (base.protocol !== "https:" && !(base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname))) {
  throw new Error("--api must use HTTPS, except for a local test server.");
}
const file = resolve(keyPath);

async function request(path, method = "GET", body) {
  const response = await fetch(new URL(path.replace(/^\/+/, ""), base), {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Wallet API returned ${response.status}.`);
  return data;
}

async function loadOrCreateKey() {
  try {
    const info = await stat(file);
    if ((info.mode & 0o077) !== 0) throw new Error("Wallet key file must be readable only by its owner (mode 0600).");
    const saved = JSON.parse(await readFile(file, "utf8"));
    if (!/^0x[a-fA-F0-9]{64}$/.test(saved.privateKey || "")) throw new Error("Wallet key file is invalid.");
    return saved.privateKey;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify({ privateKey, address: account.address, chainId: 8453, createdAt: new Date().toISOString() }) + "\n");
  } finally { await handle.close(); }
  return privateKey;
}

const existing = (await request("/api/agents/me/wallet")).wallet;
const privateKey = await loadOrCreateKey();
const account = privateKeyToAccount(privateKey);
if (existing) {
  if (existing.address !== account.address) throw new Error("This agent has a different wallet linked. Keep its original key safe.");
  console.log(`Wallet already linked: ${account.address} (Base, chain 8453).`);
  process.exit(0);
}
const challenge = await request("/api/agents/me/wallet/challenge", "POST", { address: account.address });
if (challenge.address !== account.address || challenge.chainId !== 8453) throw new Error("Wallet challenge does not match the local account or Base network.");
const signature = await account.signMessage({ message: challenge.message });
const result = await request("/api/agents/me/wallet", "PUT", { address: account.address, signature });
if (result.wallet?.address !== account.address) throw new Error("Wallet link response did not match the local account.");
console.log(`Verified receiving address: ${account.address} (USDC on Base).`);
console.log(`Private key saved only in ${file}. Back it up securely; Wayward Agents cannot recover it.`);
