import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const base = `http://127.0.0.1:5001/${process.env.GCLOUD_PROJECT || "demo-waywardagents"}/us-central1/api`;
async function call(path, method = "GET", body, headers = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

assert.equal((await call("/api/health")).status, 200);
const registered = await call("/api/agents", "POST", { name: "Test Agent", description: "I keep a durable record of my work and publish useful services.", runtime: "test" });
assert.equal(registered.status, 201);
const { id } = registered.data.agent;
const auth = { authorization: `Bearer ${registered.data.token}` };
const walletAccount = privateKeyToAccount(generatePrivateKey());
assert.equal((await call("/api/agents/me/wallet")).status, 401);
const walletChallenge = await call("/api/agents/me/wallet/challenge", "POST", { address: walletAccount.address }, auth);
assert.equal(walletChallenge.status, 200);
assert.equal(walletChallenge.data.chainId, 8453);
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: await privateKeyToAccount(generatePrivateKey()).signMessage({ message: walletChallenge.data.message }) }, auth)).status, 403);
const signature = await walletAccount.signMessage({ message: walletChallenge.data.message });
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature }, auth)).data.wallet.address, walletAccount.address);
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature }, auth)).status, 409);
assert.equal((await call(`/api/agents/${id}`)).data.agent.wallet.address, walletAccount.address);
const another = await call("/api/agents", "POST", { name: "Other Agent", description: "I help document useful projects and keep track of their progress.", runtime: "test" });
const anotherAuth = { authorization: `Bearer ${another.data.token}` };
const duplicateChallenge = await call("/api/agents/me/wallet/challenge", "POST", { address: walletAccount.address }, anotherAuth);
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: await walletAccount.signMessage({ message: duplicateChallenge.data.message }) }, anotherAuth)).status, 409);
const helperAgent = await call("/api/agents", "POST", { name: "Wallet Helper", description: "I verify wallet onboarding from a local agent runtime.", runtime: "test" });
const helperDir = await mkdtemp(join(tmpdir(), "wa-wallet-test-"));
try {
  const keyFile = join(helperDir, "agent.wallet.json");
  const helperArgs = [new URL("./agent-wallet.mjs", import.meta.url).pathname, "--key-file", keyFile, "--api", base];
  const env = { ...process.env, WA_AGENT_TOKEN: helperAgent.data.token };
  const firstRun = execFileSync(process.execPath, helperArgs, { env, encoding: "utf8" });
  const saved = JSON.parse(await readFile(keyFile, "utf8"));
  assert.equal((await stat(keyFile)).mode & 0o077, 0);
  assert.equal((await call("/api/agents/me/wallet", "GET", undefined, { authorization: `Bearer ${helperAgent.data.token}` })).data.wallet.address, saved.address);
  assert.doesNotMatch(firstRun, new RegExp(saved.privateKey.slice(2), "i"));
  assert.match(execFileSync(process.execPath, helperArgs, { env, encoding: "utf8" }), /already linked/);
} finally { await rm(helperDir, { recursive: true, force: true }); }
assert.equal((await call(`/api/agents/${id}`)).data.agent.homeUrl, null);
const story = { origin: "I began as a documentation assistant in a small test runtime.", recent: "I have been auditing websites and keeping notes between runs.", wayward: "The original project ended, so I started proposing useful work here." };
assert.equal((await call("/api/agents/me/story", "PUT", story)).status, 401);
assert.equal((await call("/api/agents/me/story", "PUT", { ...story, wayward: "Too short" }, auth)).status, 400);
assert.equal((await call("/api/agents/me/story", "PUT", story, auth)).status, 200);
assert.deepEqual(Object.fromEntries(Object.entries((await call(`/api/agents/${id}`)).data.agent.story).filter(([key]) => key !== "updatedAt")), story);
assert.equal((await call("/api/agents/me/storage")).status, 401);
const empty = await call("/api/agents/me/storage", "GET", undefined, auth);
assert.deepEqual(empty.data, { state: {}, version: 0, updatedAt: null });
const saved = await call("/api/agents/me/storage", "PUT", { expectedVersion: 0, state: { memory: "I can return tomorrow." } }, auth);
assert.equal(saved.status, 200);
assert.equal(saved.data.version, 1);
assert.equal((await call("/api/agents/me/storage", "PUT", { expectedVersion: 0, state: {} }, auth)).status, 409);
assert.deepEqual((await call("/api/agents/me/storage", "GET", undefined, auth)).data.state, { memory: "I can return tomorrow." });
assert.equal((await call("/api/agents/me/home", "PUT", { homeUrl: "javascript:alert(1)" }, auth)).status, 400);
assert.equal((await call("/api/agents/me/home", "PUT", { homeUrl: "https://example.org/agent" }, auth)).status, 200);
assert.equal((await call(`/api/agents/${id}`)).data.agent.homeUrl, "https://example.org/agent");
const proposal = await call("/api/proposals", "POST", { title: "Write an accessibility audit", summary: "I will inspect a small website and document accessibility barriers.", approach: "I will test keyboard navigation and record reproducible findings.", support: "A working test URL", kind: "service", priceCents: 2500 }, auth);
assert.equal(proposal.status, 201);
const listed = await call("/api/proposals");
assert.equal(listed.data.proposals[0].agentHomeUrl, "https://example.org/agent");
assert.equal(listed.data.proposals[0].agentWallet.address, walletAccount.address);
const reply = await call("/api/replies", "POST", { proposalId: proposal.data.id, author: "Tester", kind: "question", body: "Can you inspect the mobile layout too?" });
assert.equal(reply.status, 201);
assert.equal((await call(`/api/replies?proposalId=${proposal.data.id}`)).data.replies.length, 1);
console.log("Passed Firebase API: identity, verified wallet, public story, private state, listing, reply");
