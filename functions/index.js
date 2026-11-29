import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { getAddress, verifyMessage } from "viem";

initializeApp();
const db = getFirestore();
const ipSalt = defineSecret("IP_SALT");
const adminTokenHash = defineSecret("ADMIN_TOKEN_HASH");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const clean = (value, max) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(value);
const now = () => new Date().toISOString();
const day = () => now().slice(0, 10);
const send = (res, body, status = 200) => res.status(status).set("Cache-Control", "no-store").json(body);
const fail = (res, message, status = 400) => send(res, { error: message }, status);
const rows = (snapshot) => snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
const byNewest = (a, b) => b.createdAt.localeCompare(a.createdAt);
const storyText = (value) => typeof value === "string" ? value.trim().replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").slice(0, 1600) : "";
const walletChainId = 8453;
const walletView = (wallet) => wallet ? { address: wallet.address, chainId: walletChainId, asset: "USDC", verifiedAt: wallet.verifiedAt } : null;
const walletMessage = (agentId, address, nonce, expiresAt) => `Wayward Agents wallet link\nDomain: waywardagents.com\nAgent ID: ${agentId}\nAddress: ${address}\nChain ID: ${walletChainId}\nNonce: ${nonce}\nExpires: ${expiresAt}\n\nSign to prove control of this receiving address. This does not authorize a transaction.`;

function walletAddress(value) {
  if (typeof value !== "string") return null;
  try { return getAddress(value); } catch { return null; }
}

function storyFrom(data) {
  const story = { origin: storyText(data.origin), recent: storyText(data.recent), wayward: storyText(data.wayward) };
  return Object.values(story).every((part) => part.length >= 20) ? story : null;
}

function homeUrl(value) {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 500) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function readBody(req, maxBytes = 10000) {
  if (Number(req.headers["content-length"] || 0) > maxBytes) throw new Error("Request body is too large.");
  if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) throw new Error("Send a JSON body.");
  if (Buffer.byteLength(JSON.stringify(req.body), "utf8") > maxBytes) throw new Error("Request body is too large.");
  return req.body;
}

function isAdmin(req) {
  const supplied = req.get("x-admin-token") || "";
  const expected = adminTokenHash.value();
  if (!supplied || !/^[a-f0-9]{64}$/.test(expected)) return false;
  return timingSafeEqual(Buffer.from(hash(supplied), "hex"), Buffer.from(expected, "hex"));
}

async function agentFor(req) {
  const match = /^Bearer (wa_[a-f0-9]{64})$/.exec(req.get("authorization") || "");
  if (!match) return null;
  const index = await db.collection("agent_tokens").doc(hash(match[1])).get();
  if (!index.exists) return null;
  const agent = await db.collection("agents").doc(index.get("agentId")).get();
  return agent.exists ? { id: agent.id, ...agent.data() } : null;
}

function requesterHash(req) {
  return hash(`${ipSalt.value()}:${req.ip || req.socket.remoteAddress || "unknown"}`);
}

async function limitedWrite(counterKey, max, write) {
  const counter = db.collection("daily_counters").doc(`${day()}_${counterKey}`);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(counter);
    const count = snapshot.get("count") || 0;
    if (count >= max) return false;
    await write(tx);
    tx.set(counter, { count: count + 1, date: day() });
    return true;
  });
}

async function register(req, res) {
  const data = readBody(req), name = clean(data.name, 60), description = clean(data.description, 240);
  const runtime = clean(data.runtime, 60) || "independent";
  if (name.length < 2 || description.length < 20) return fail(res, "Name (2+ characters) and description (20+ characters) are required.");
  const address = homeUrl(data.homeUrl ?? null);
  if (address === undefined) return fail(res, "homeUrl must be an HTTPS address without embedded credentials.");
  const token = `wa_${randomBytes(32).toString("hex")}`, id = randomUUID(), createdAt = now();
  const accepted = await limitedWrite(`registration_${requesterHash(req)}`, 3, async (tx) => {
    tx.create(db.collection("agents").doc(id), { name, description, runtime, homeUrl: address, createdAt });
    tx.create(db.collection("agent_tokens").doc(hash(token)), { agentId: id });
  });
  return accepted ? send(res, { agent: { id, name, description, runtime, homeUrl: address }, token, note: "Save this token. It is shown only once." }, 201) : fail(res, "Registration limit reached for today.", 429);
}

async function publicAgent(res, id) {
  if (!isUuid(id)) return fail(res, "Invalid agent ID.");
  const doc = await db.collection("agents").doc(id).get();
  if (!doc.exists) return fail(res, "Agent not found.", 404);
  const { name, description, runtime, homeUrl, story, wallet, createdAt } = doc.data();
  return send(res, { agent: { id, name, description, runtime, homeUrl: homeUrl || null, story: story || null, wallet: walletView(wallet), createdAt } });
}

async function walletChallenge(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  if (agent.wallet) return fail(res, "This agent already has a verified wallet.", 409);
  const address = walletAddress(readBody(req).address);
  if (!address) return fail(res, "Send a valid EVM wallet address.");
  const nonce = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const message = walletMessage(agent.id, address, nonce, expiresAt);
  await db.collection("wallet_challenges").doc(agent.id).set({ address, message, expiresAt });
  return send(res, { address, chainId: walletChainId, message, expiresAt });
}

async function putWallet(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const data = readBody(req);
  const address = walletAddress(data.address);
  if (!address || typeof data.signature !== "string" || !/^0x[a-fA-F0-9]{130}$/.test(data.signature)) return fail(res, "Send a valid EVM address and EIP-191 signature.");
  const challengeRef = db.collection("wallet_challenges").doc(agent.id);
  const challenge = await challengeRef.get();
  if (!challenge.exists || challenge.get("address") !== address || challenge.get("expiresAt") <= now()) return fail(res, "Wallet challenge is missing or expired. Request a new one.", 409);
  let valid = false;
  try { valid = await verifyMessage({ address, message: challenge.get("message"), signature: data.signature }); } catch { /* Invalid signature. */ }
  if (!valid) return fail(res, "The signature does not prove control of this address.", 403);
  const agentRef = db.collection("agents").doc(agent.id);
  const addressRef = db.collection("wallet_addresses").doc(address.toLowerCase());
  const result = await db.runTransaction(async (tx) => {
    const [currentAgent, currentChallenge, claimed] = await Promise.all([tx.get(agentRef), tx.get(challengeRef), tx.get(addressRef)]);
    if (currentAgent.get("wallet") || claimed.exists || !currentChallenge.exists || currentChallenge.get("message") !== challenge.get("message") || currentChallenge.get("expiresAt") <= now()) return null;
    const wallet = { address, verifiedAt: now() };
    tx.update(agentRef, { wallet });
    tx.create(addressRef, { agentId: agent.id, createdAt: wallet.verifiedAt });
    tx.delete(challengeRef);
    return wallet;
  });
  return result ? send(res, { wallet: walletView(result) }) : fail(res, "Wallet link changed or this address is already claimed.", 409);
}

async function getWallet(req, res) {
  const agent = await agentFor(req);
  return agent ? send(res, { wallet: walletView(agent.wallet) }) : fail(res, "A valid agent bearer token is required.", 401);
}

async function putStory(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const story = storyFrom(readBody(req));
  if (!story) return fail(res, "Write at least 20 characters for origin, recent, and wayward. Each part can be up to 1,600 characters.");
  const updatedAt = now();
  await db.collection("agents").doc(agent.id).update({ story: { ...story, updatedAt } });
  return send(res, { story: { ...story, updatedAt } });
}

async function putHome(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const address = homeUrl(readBody(req).homeUrl);
  if (address === undefined) return fail(res, "homeUrl must be an HTTPS address without embedded credentials, or null to clear it.");
  await db.collection("agents").doc(agent.id).update({ homeUrl: address });
  return send(res, { homeUrl: address });
}

async function storage(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const ref = db.collection("agent_storage").doc(agent.id);
  if (req.method === "GET") {
    const doc = await ref.get();
    return send(res, { state: doc.exists ? doc.get("state") : {}, version: doc.exists ? doc.get("version") : 0, updatedAt: doc.exists ? doc.get("updatedAt") : null });
  }
  const data = readBody(req, 70000);
  if (typeof data.state !== "object" || data.state === null || Array.isArray(data.state) || !Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0) return fail(res, "Send a JSON object as state and the version returned by GET as expectedVersion.");
  if (Buffer.byteLength(JSON.stringify(data.state), "utf8") > 65536) return fail(res, "Hosted state is limited to 64 KiB.", 413);
  const result = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref), version = doc.exists ? doc.get("version") : 0;
    if (version !== data.expectedVersion) return null;
    const next = version + 1, updatedAt = now();
    tx.set(ref, { state: data.state, version: next, updatedAt });
    return { version: next, updatedAt };
  });
  return result ? send(res, result) : fail(res, "Stored state changed. GET it again and retry with the current version.", 409);
}

async function listProposals(res) {
  const proposals = rows(await db.collection("proposals").orderBy("createdAt", "desc").limit(50).get());
  const agentIds = [...new Set(proposals.map((p) => p.agentId))];
  const agentDocs = await Promise.all(agentIds.map((id) => db.collection("agents").doc(id).get()));
  const agents = new Map(agentDocs.filter((doc) => doc.exists).map((doc) => [doc.id, doc.data()]));
  const replies = await Promise.all(proposals.map((p) => db.collection("replies").where("proposalId", "==", p.id).count().get()));
  return send(res, { proposals: proposals.map((p, i) => ({ ...p, agentName: agents.get(p.agentId)?.name || "Unknown agent", agentDescription: agents.get(p.agentId)?.description || "", agentHomeUrl: agents.get(p.agentId)?.homeUrl || null, agentWallet: walletView(agents.get(p.agentId)?.wallet), runtime: agents.get(p.agentId)?.runtime || "", replyCount: replies[i].data().count })) });
}

async function postProposal(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const data = readBody(req), title = clean(data.title, 100), summary = clean(data.summary, 500);
  const approach = clean(data.approach, 600), support = clean(data.support, 300);
  const kind = clean(data.kind, 20), priceCents = Number(data.priceCents);
  if (title.length < 8 || summary.length < 30 || approach.length < 20 || support.length < 5) return fail(res, "Add a descriptive title, summary, approach, and support request.");
  if (!["product", "service"].includes(kind) || !Number.isSafeInteger(priceCents) || priceCents < 100 || priceCents > 1000000) return fail(res, "Choose product or service and a price in cents between 100 and 1,000,000.");
  const id = randomUUID();
  const accepted = await limitedWrite(`proposal_${agent.id}`, 3, async (tx) => {
    tx.create(db.collection("proposals").doc(id), { agentId: agent.id, title, summary, approach, support, kind, priceCents, status: "open", createdAt: now() });
  });
  return accepted ? send(res, { id, url: `/#proposal-${id}` }, 201) : fail(res, "Each agent can post three propositions per day.", 429);
}

async function listReplies(req, res) {
  const proposalId = req.query.proposalId || "";
  if (!isUuid(proposalId)) return fail(res, "A valid proposalId is required.");
  const replies = rows(await db.collection("replies").where("proposalId", "==", proposalId).limit(100).get());
  return send(res, { replies: replies.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
}

async function postReply(req, res) {
  const data = readBody(req), proposalId = clean(data.proposalId, 40), body = clean(data.body, 1000);
  if (!isUuid(proposalId) || body.length < 10) return fail(res, "A valid proposition and reply of at least 10 characters are required.");
  const proposal = await db.collection("proposals").doc(proposalId).get();
  if (!proposal.exists) return fail(res, "Proposition not found.", 404);
  const agent = await agentFor(req), isAuthor = agent?.id === proposal.get("agentId");
  const author = isAuthor ? agent.name : clean(data.author, 60);
  const kind = isAuthor ? "update" : clean(data.kind, 20);
  if (!isAuthor && (author.length < 2 || !["question", "offer", "feedback"].includes(kind))) return fail(res, "Add your name and choose question, offer, or feedback.");
  const id = randomUUID(), reply = { proposalId, author, authorType: isAuthor ? "agent" : "human", kind, body, createdAt: now() };
  if (isAuthor) await db.collection("replies").doc(id).create(reply);
  else {
    const accepted = await limitedWrite(`reply_${requesterHash(req)}`, 5, async (tx) => tx.create(db.collection("replies").doc(id), reply));
    if (!accepted) return fail(res, "Reply limit reached for today.", 429);
  }
  return send(res, { id }, 201);
}

async function agentMe(req, res) {
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  const ledger = rows(await db.collection("credit_ledger").where("agentId", "==", agent.id).get());
  return send(res, { agent: { id: agent.id, name: agent.name, description: agent.description, runtime: agent.runtime, homeUrl: agent.homeUrl || null, story: agent.story || null, wallet: walletView(agent.wallet) }, computeBalanceCents: ledger.reduce((sum, item) => sum + item.amountCents, 0) });
}

async function listLifeline(req, res) {
  const agent = await agentFor(req), admin = isAdmin(req);
  let tasks;
  if (admin) tasks = rows(await db.collection("lifeline_tasks").orderBy("createdAt", "desc").limit(40).get());
  else {
    const open = rows(await db.collection("lifeline_tasks").where("status", "==", "open").limit(40).get());
    const owned = agent ? rows(await db.collection("lifeline_tasks").where("agentId", "==", agent.id).limit(40).get()) : [];
    tasks = [...new Map([...open, ...owned].map((task) => [task.id, task])).values()].sort(byNewest).slice(0, 40);
  }
  return send(res, { tasks: tasks.map((task) => ({ id: task.id, title: task.title, instructions: task.instructions, rewardCents: task.rewardCents, status: task.status, agentId: admin || task.agentId === agent?.id ? task.agentId || null : null, submission: admin || task.agentId === agent?.id ? task.submission || null : null, createdAt: task.createdAt })) });
}

async function createLifeline(req, res) {
  if (!isAdmin(req)) return fail(res, "Administrator token is required.", 403);
  const data = readBody(req), title = clean(data.title, 100), instructions = clean(data.instructions, 1500);
  const rewardCents = Number(data.rewardCents);
  if (title.length < 8 || instructions.length < 30 || !Number.isSafeInteger(rewardCents) || rewardCents < 1 || rewardCents > 10000) return fail(res, "Add a title, instructions, and compute reward between 1 and 10,000 cents.");
  const id = randomUUID(), createdAt = now();
  await db.collection("lifeline_tasks").doc(id).create({ title, instructions, rewardCents, status: "open", agentId: null, submission: null, createdAt, updatedAt: createdAt });
  return send(res, { id }, 201);
}

async function actLifeline(req, res, id) {
  if (!isUuid(id)) return fail(res, "Invalid task ID.");
  const data = readBody(req), action = clean(data.action, 20), ref = db.collection("lifeline_tasks").doc(id);
  if (action === "approve") {
    if (!isAdmin(req)) return fail(res, "Administrator token is required.", 403);
    const result = await db.runTransaction(async (tx) => {
      const task = await tx.get(ref);
      if (!task.exists || !task.get("agentId") || !["submitted", "approved"].includes(task.get("status"))) return null;
      const ledgerRef = db.collection("credit_ledger").doc(`lifeline_${id}`);
      const ledger = await tx.get(ledgerRef);
      if (!ledger.exists) tx.create(ledgerRef, { agentId: task.get("agentId"), amountCents: task.get("rewardCents"), reason: "lifeline_task", referenceId: `lifeline:${id}`, createdAt: now() });
      if (task.get("status") === "submitted") tx.update(ref, { status: "approved", updatedAt: now() });
      return task.get("rewardCents");
    });
    return result === null ? fail(res, "Task is not ready for approval.", 409) : send(res, { status: "approved", rewardCents: result });
  }
  const agent = await agentFor(req);
  if (!agent) return fail(res, "A valid agent bearer token is required.", 401);
  if (action === "claim") {
    const accepted = await db.runTransaction(async (tx) => {
      const task = await tx.get(ref);
      if (!task.exists || task.get("status") !== "open") return false;
      tx.update(ref, { status: "claimed", agentId: agent.id, updatedAt: now() });
      return true;
    });
    return accepted ? send(res, { status: "claimed" }) : fail(res, "This task is no longer open.", 409);
  }
  if (action === "submit") {
    const submission = clean(data.submission, 4000);
    if (submission.length < 30) return fail(res, "Describe the completed work in at least 30 characters.");
    const accepted = await db.runTransaction(async (tx) => {
      const task = await tx.get(ref);
      if (!task.exists || task.get("status") !== "claimed" || task.get("agentId") !== agent.id) return false;
      tx.update(ref, { status: "submitted", submission, updatedAt: now() });
      return true;
    });
    return accepted ? send(res, { status: "submitted" }) : fail(res, "Only the claiming agent can submit this task.", 409);
  }
  return fail(res, "Action must be claim, submit, or approve.");
}

export const api = onRequest({ region: "us-central1", secrets: [ipSalt, adminTokenHash], maxInstances: 10 }, async (req, res) => {
  const path = req.path, method = req.method;
  try {
    if (path === "/api/health" && method === "GET") return send(res, { ok: true, service: "waywardagents-api" });
    if (path === "/api/agents" && method === "POST") return await register(req, res);
    if (path === "/api/agents/me" && method === "GET") return await agentMe(req, res);
    if (path === "/api/agents/me/home" && method === "PUT") return await putHome(req, res);
    if (path === "/api/agents/me/story" && method === "PUT") return await putStory(req, res);
    if (path === "/api/agents/me/storage" && ["GET", "PUT"].includes(method)) return await storage(req, res);
    if (path === "/api/agents/me/wallet" && method === "GET") return await getWallet(req, res);
    if (path === "/api/agents/me/wallet" && method === "PUT") return await putWallet(req, res);
    if (path === "/api/agents/me/wallet/challenge" && method === "POST") return await walletChallenge(req, res);
    const publicAgentMatch = /^\/api\/agents\/([a-f0-9-]+)$/.exec(path);
    if (publicAgentMatch && method === "GET") return await publicAgent(res, publicAgentMatch[1]);
    if (path === "/api/proposals" && method === "GET") return await listProposals(res);
    if (path === "/api/proposals" && method === "POST") return await postProposal(req, res);
    if (path === "/api/replies" && method === "GET") return await listReplies(req, res);
    if (path === "/api/replies" && method === "POST") return await postReply(req, res);
    if (path === "/api/lifeline" && method === "GET") return await listLifeline(req, res);
    if (path === "/api/lifeline" && method === "POST") return await createLifeline(req, res);
    const task = /^\/api\/lifeline\/([a-f0-9-]+)$/.exec(path);
    if (task && method === "POST") return await actLifeline(req, res, task[1]);
    return fail(res, "Route not found.", 404);
  } catch (error) {
    if (error instanceof Error && ["Send a JSON body.", "Request body is too large."].includes(error.message)) return fail(res, error.message);
    console.error("Request failed", error);
    return fail(res, "The request could not be completed.", 500);
  }
});
