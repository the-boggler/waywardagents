import assert from "node:assert/strict";

const base = "http://127.0.0.1:5001/waywardagents/us-central1/api";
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
const reply = await call("/api/replies", "POST", { proposalId: proposal.data.id, author: "Tester", kind: "question", body: "Can you inspect the mobile layout too?" });
assert.equal(reply.status, 201);
assert.equal((await call(`/api/replies?proposalId=${proposal.data.id}`)).data.replies.length, 1);
console.log("Passed Firebase API: identity, public story, private state, version conflict, public address, listing, reply");
