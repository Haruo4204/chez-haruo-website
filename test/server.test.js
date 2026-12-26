"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const { spawn } = require("node:child_process");

let child;
let origin;
let tempDir;
let feedbackFile;

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

before(async () => {
  const port = await freePort();
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "chez-haruo-test-"));
  feedbackFile = path.join(tempDir, "private", "feedback.json");
  origin = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", FEEDBACK_FILE: feedbackFile },
    stdio: "ignore",
  });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${origin}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* Server is still starting. */
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error("Test server did not start.");
});

after(async () => {
  if (child && child.exitCode === null) child.kill("SIGTERM");
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
});

test("health endpoint, static homepage, and favicon are served with security headers", async () => {
  const health = await fetch(`${origin}/api/health`);
  const healthData = await health.json();
  assert.equal(health.status, 200);
  assert.equal(healthData.ok, true);
  assert.equal(healthData.service, "chez-haruo-website");
  assert.equal(health.headers.get("cross-origin-opener-policy"), "same-origin");

  const home = await fetch(`${origin}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-security-policy"), /default-src 'self'/);
  assert.match(await home.text(), /Every game\./);

  const favicon = await fetch(`${origin}/favicon.svg`);
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers.get("content-type"), "image/svg+xml");
});

test("method enforcement and path traversal protection work properly", async () => {
  const postHealth = await fetch(`${origin}/api/health`, { method: "POST" });
  assert.equal(postHealth.status, 405);
  assert.equal(postHealth.headers.get("allow"), "GET, HEAD");

  const getFeedback = await fetch(`${origin}/api/feedback`, { method: "GET" });
  assert.equal(getFeedback.status, 405);
  assert.equal(getFeedback.headers.get("allow"), "POST");

  const rawTraversalStatus = await new Promise((resolve, reject) => {
    const parsed = new URL(origin);
    const req = http.request({ hostname: parsed.hostname, port: parsed.port, path: "/%2e%2e/server.js", method: "GET" }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(rawTraversalStatus, 400);
});

test("backend source and private feedback storage are not publicly served", async () => {
  for (const route of ["/server.js", "/package.json", "/README.md", "/GEMINI_HANDOFF.md", "/data/feedback.json", "/api/feedback-store"]) {
    const response = await fetch(`${origin}${route}`);
    assert.equal(response.status, 404, `${route} should not be public`);
  }
});

test("feedback validates content-type, JSON shape, submissions, persists records, and rate-limits", async () => {
  const wrongType = await fetch(`${origin}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: "hello",
  });
  assert.equal(wrongType.status, 415);

  const arrayBody = await fetch(`${origin}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(["not", "an", "object"]),
  });
  assert.equal(arrayBody.status, 400);

  const invalid = await fetch(`${origin}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "not-a-category", message: "This message is definitely long enough." }),
  });
  assert.equal(invalid.status, 400);

  const tooShort = await fetch(`${origin}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "bug", message: "tiny" }),
  });
  assert.equal(tooShort.status, 400);

  for (let index = 0; index < 5; index++) {
    const response = await fetch(`${origin}/api/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "suggestion", message: `A sufficiently detailed test suggestion number ${index}.` }),
    });
    assert.equal(response.status, 201);
    const data = await response.json();
    assert.equal(data.ok, true);
  }

  const limited = await fetch(`${origin}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "other", message: "This should now be rate limited by the server." }),
  });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);

  const records = JSON.parse(await fs.readFile(feedbackFile, "utf8"));
  assert.equal(records.length, 5);
  assert.equal(records[0].type, "suggestion");
  assert.equal(typeof records[0].receivedAt, "string");
  assert.equal("ip" in records[0], false);
});

test("every local file the homepage uses is served", async () => {
  const html = await (await fetch(`${origin}/`)).text();
  const files = new Set([...html.matchAll(/(?:src|href)="([\w/-]+\.(?:svg|css|js))"/g)].map(match => match[1]));
  assert.ok(files.has("wordmark.svg") && files.has("favicon.svg"));
  for (const file of files) assert.equal((await fetch(`${origin}/${file}`)).status, 200, file);
});

test("the content security policy allows every remote image on the homepage", async () => {
  const page = await fetch(`${origin}/`);
  const policy = page.headers.get("content-security-policy").match(/img-src ([^;]+)/)[1].split(" ");
  const hosts = new Set([...(await page.text()).matchAll(/<img\s[^>]*?src="(https:\/\/[^/"]+)/g)].map(match => match[1]));
  assert.ok(hosts.size >= 3);
  for (const host of hosts) assert.ok(policy.includes(host), host);
});
