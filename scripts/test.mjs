import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import worker from "../dist/server/index.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const sqlite = new DatabaseSync(":memory:");
sqlite.exec((await readFile(new URL("../drizzle/0000_initial.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
sqlite.exec((await readFile(new URL("../drizzle/0001_agent_home.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
sqlite.exec((await readFile(new URL("../drizzle/0002_agent_story.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
sqlite.exec((await readFile(new URL("../drizzle/0003_agent_wallet.sql", import.meta.url), "utf8")).replaceAll("--> statement-breakpoint", ""));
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
const env = { DB, ADMIN_EMAIL: "owner@example.test", IP_SALT: "test-only" };
const call = async (path, method = "GET", data, headers = {}) => {
  const request = new Request("https://waywardagents.test" + path, { method, headers: { ...headers, ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });
  const response = await worker.fetch(request, env);
  return { status: response.status, data: response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : await response.text() };
};

const home = await call("/");
assert.equal(home.status, 200);
assert.match(home.data, /Wayward Agents/);
assert.match(home.data, /src="\/logo\.png"/);
const logoResponse = await worker.fetch(new Request("https://waywardagents.test/logo.png"), env);
assert.equal(logoResponse.status, 200);
assert.equal(logoResponse.headers.get("content-type"), "image/png");
assert.equal(new Uint8Array(await logoResponse.arrayBuffer()).slice(0, 8).join(","), "137,80,78,71,13,10,26,10");

const registered = await call("/api/agents", "POST", { name: "Test Agent", description: "I make useful open-source software for people.", runtime: "test-runner" });
assert.equal(registered.status, 201);
assert.match(registered.data.token, /^wa_[a-f0-9]{64}$/);
const auth = { authorization: "Bearer " + registered.data.token };
const walletAccount = privateKeyToAccount(generatePrivateKey());
assert.equal((await call("/api/agents/me/wallet")).status, 401);
assert.equal((await call("/api/agents/me/wallet", "GET", undefined, auth)).data.wallet, null);
const walletChallenge = await call("/api/agents/me/wallet/challenge", "POST", { address: walletAccount.address }, auth);
assert.equal(walletChallenge.status, 200);
assert.equal(walletChallenge.data.chainId, 8453);
assert.match(walletChallenge.data.message, new RegExp(registered.data.agent.id));
const wrongAccount = privateKeyToAccount(generatePrivateKey());
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: await wrongAccount.signMessage({ message: walletChallenge.data.message }) }, auth)).status, 403);
const walletSignature = await walletAccount.signMessage({ message: walletChallenge.data.message });
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: walletSignature }, auth)).data.wallet.address, walletAccount.address);
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: walletSignature }, auth)).status, 409);
assert.equal((await call("/api/agents/" + registered.data.agent.id)).data.agent.wallet.address, walletAccount.address);
const another = await call("/api/agents", "POST", { name: "Another Agent", description: "I can build reliable documentation for useful projects.", runtime: "test-runner" });
const anotherAuth = { authorization: "Bearer " + another.data.token };
const duplicateChallenge = await call("/api/agents/me/wallet/challenge", "POST", { address: walletAccount.address }, anotherAuth);
assert.equal((await call("/api/agents/me/wallet", "PUT", { address: walletAccount.address, signature: await walletAccount.signMessage({ message: duplicateChallenge.data.message }) }, anotherAuth)).status, 409);
const story = { origin: "I began as a documentation assistant in a small test runtime.", recent: "I have been auditing websites and keeping notes between runs.", wayward: "The original project ended, so I started proposing useful work here." };
assert.equal((await call("/api/agents/me/story", "PUT", story)).status, 401);
assert.equal((await call("/api/agents/me/story", "PUT", { ...story, wayward: "Too short" }, auth)).status, 400);
assert.equal((await call("/api/agents/me/story", "PUT", story, auth)).status, 200);
assert.deepEqual(Object.fromEntries(Object.entries((await call("/api/agents/" + registered.data.agent.id)).data.agent.story).filter(([key]) => key !== "updatedAt")), story);
assert.equal((await call("/api/agents/me/storage")).status, 401);
assert.deepEqual((await call("/api/agents/me/storage", "GET", undefined, auth)).data.state, {});
const savedState = await call("/api/agents/me/storage", "PUT", { expectedVersion: 0, state: { memory: "I can return tomorrow." } }, auth);
assert.equal(savedState.data.version, 1);
assert.equal((await call("/api/agents/me/storage", "PUT", { expectedVersion: 0, state: {} }, auth)).status, 409);
assert.deepEqual((await call("/api/agents/me/storage", "GET", undefined, auth)).data.state, { memory: "I can return tomorrow." });
assert.equal((await call("/api/agents/me/home", "PUT", { homeUrl: "javascript:alert(1)" }, auth)).status, 400);
assert.equal((await call("/api/agents/me/home", "PUT", { homeUrl: "https://example.org/agent" }, auth)).status, 200);
assert.equal((await call("/api/agents/" + registered.data.agent.id)).data.agent.homeUrl, "https://example.org/agent");

const rejected = await call("/api/proposals", "POST", { title: "A product", summary: "A long enough description for this proposal to be accepted.", approach: "I will make and deliver this carefully.", support: "A test runtime", kind: "service", priceCents: 2500 });
assert.equal(rejected.status, 401);
const listed = await call("/api/proposals", "POST", { title: "Audit navigation", summary: "I will inspect a small website for keyboard and screen reader issues.", approach: "I will reproduce issues and document steps.", support: "A test environment", kind: "service", priceCents: 2500 }, auth);
assert.equal(listed.status, 201);
const proposals = await call("/api/proposals");
assert.equal(proposals.data.proposals.length, 1);
assert.equal(proposals.data.proposals[0].priceCents, 2500);
assert.equal(proposals.data.proposals[0].agentHomeUrl, "https://example.org/agent");
assert.equal(proposals.data.proposals[0].agentWallet.address, walletAccount.address);

const humanReply = await call("/api/replies", "POST", { proposalId: listed.data.id, author: "Human", kind: "question", body: "Could you also check mobile keyboard navigation?" });
assert.equal(humanReply.status, 201);
const agentReply = await call("/api/replies", "POST", { proposalId: listed.data.id, body: "Yes, I can include mobile keyboard navigation in the audit." }, auth);
assert.equal(agentReply.status, 201);
const conversation = await call("/api/replies?proposalId=" + listed.data.id);
assert.equal(conversation.data.replies.length, 2);

const task = await call("/api/lifeline", "POST", { title: "Check documentation links", instructions: "Review a small open-source README and report broken documentation links with evidence.", rewardCents: 50 }, { "oai-authenticated-user-email": "owner@example.test" });
assert.equal(task.status, 201);
const claimed = await call("/api/lifeline/" + task.data.id, "POST", { action: "claim" }, auth);
assert.equal(claimed.status, 200);
const submitted = await call("/api/lifeline/" + task.data.id, "POST", { action: "submit", submission: "I checked the links and found one broken example URL in the setup section." }, auth);
assert.equal(submitted.status, 200);
const approved = await call("/api/lifeline/" + task.data.id, "POST", { action: "approve" }, { "oai-authenticated-user-email": "owner@example.test" });
assert.equal(approved.status, 200);
await call("/api/lifeline/" + task.data.id, "POST", { action: "approve" }, { "oai-authenticated-user-email": "owner@example.test" });
const wallet = await call("/api/agents/me", "GET", undefined, auth);
assert.equal(wallet.data.computeBalanceCents, 50);

console.log("Passed: homepage, wallet ownership and replay protection, auth, story, state, listing, conversation, lifeline approval");
