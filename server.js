"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const PORT = process.env.PORT !== undefined ? Number.parseInt(process.env.PORT, 10) : 3000;
const HOST = process.env.HOST || "0.0.0.0";
const REPO = "Haruo4204/chez-haruo";
const GITHUB_API = "https://api.github.com";
const FEEDBACK_FILE = process.env.FEEDBACK_FILE || path.join(ROOT, "data", "feedback.json");
const MAX_BODY = 6 * 1024;
const MAX_URL_LENGTH = 2048;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT = 5;

const cache = new Map();
const inFlight = new Map();
const rateLimits = new Map();
let feedbackQueue = Promise.resolve();
let feedbackRecords = [];
let shuttingDown = false;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
};

const PUBLIC_FILES = new Set([
  "/index.html",
  "/styles.css",
  "/script.js",
  "/favicon.svg",
  "/wordmark.svg",
]);

function log(level, message, meta = {}) {
  // Deliberately never log feedback message bodies or client IP addresses.
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, message, ...meta })}\n`);
}

function sendJson(res, status, payload, extraHeaders = {}, method = "GET") {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  if (method === "HEAD") return res.end();
  return res.end(body);
}

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https://raw.githubusercontent.com https://shared.steamstatic.com https://store-images.s-microsoft.com",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
    ].join("; ")
  );
}

async function githubJson(endpoint) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "chez-haruo-website/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(`${GITHUB_API}${endpoint}`, {
    headers,
    signal: AbortSignal.timeout(6500),
  });
  if (response.status === 404) return { notFound: true };
  if (!response.ok) {
    const error = new Error(`GitHub API returned ${response.status}`);
    error.status = response.status === 403 || response.status === 429 ? 503 : 502;
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) error.retryAfter = retryAfter;
    throw error;
  }
  return response.json();
}

async function cached(key, ttlMs, loader) {
  const now = Date.now();
  const current = cache.get(key);
  if (current && current.expiresAt > now) {
    return { ...current.value, stale: false };
  }

  let pending = inFlight.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const value = await loader();
        cache.set(key, { value, expiresAt: Date.now() + ttlMs, fetchedAt: Date.now() });
        return { ...value, stale: false };
      } catch (error) {
        if (current) {
          log("warn", "GitHub API unavailable; serving stale cache", { cacheKey: key, reason: error.message });
          return { ...current.value, stale: true };
        }
        throw error;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, pending);
  }
  return pending;
}

async function projectInfo() {
  return cached("project", 10 * 60 * 1000, async () => {
    const data = await githubJson(`/repos/${REPO}`);
    if (data.notFound) {
      const error = new Error("Repository metadata not found.");
      error.status = 404;
      throw error;
    }
    return {
      name: data.full_name,
      description: data.description,
      stars: data.stargazers_count,
      forks: data.forks_count,
      openIssues: data.open_issues_count,
      defaultBranch: data.default_branch,
      url: data.html_url,
      fetchedAt: new Date().toISOString(),
    };
  });
}

async function latestRelease() {
  return cached("latest-release", 5 * 60 * 1000, async () => {
    const data = await githubJson(`/repos/${REPO}/releases/latest`);
    if (data.notFound) return { available: false, fetchedAt: new Date().toISOString() };
    return {
      available: true,
      tagName: data.tag_name || "",
      name: data.name || "",
      url: data.html_url,
      publishedAt: data.published_at,
      prerelease: Boolean(data.prerelease),
      assets: (Array.isArray(data.assets) ? data.assets : []).map(asset => ({
        name: asset.name,
        size: asset.size,
        downloadUrl: asset.browser_download_url,
      })),
      fetchedAt: new Date().toISOString(),
    };
  });
}

function getClientKey(req) {
  // Only honor forwarded client addresses when explicitly deployed behind a trusted proxy.
  // Otherwise X-Forwarded-For is user-controlled and must not be trusted.
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) return forwarded.split(",")[0].trim();
  }
  // Used only as an ephemeral in-memory rate-limit key; never persisted or logged.
  return req.socket.remoteAddress || "unknown-client";
}

function checkRateLimit(req) {
  const key = getClientKey(req);
  const now = Date.now();
  let entry = rateLimits.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateLimits.set(key, entry);
  }
  entry.count += 1;
  // Keep the in-memory limiter bounded on long-lived instances.
  if (rateLimits.size > 5000) {
    for (const [candidate, value] of rateLimits) {
      if (now >= value.resetAt) rateLimits.delete(candidate);
    }
  }
  return { allowed: entry.count <= RATE_LIMIT, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

async function readJsonBody(req) {
  const declared = Number(req.headers["content-length"] || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    throw Object.assign(new Error("Request body is too large."), { status: 413 });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request body is too large."), { status: 413 });
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Object.assign(new Error("Request body must be a JSON object."), { status: 400 });
  }
  return parsed;
}

async function persistFeedback(record) {
  feedbackQueue = feedbackQueue.catch(() => {}).then(async () => {
    const nextRecords = [...feedbackRecords, record].slice(-5000);
    const directory = path.dirname(FEEDBACK_FILE);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = `${FEEDBACK_FILE}.${process.pid}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(nextRecords, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporary, FEEDBACK_FILE);
    feedbackRecords = nextRecords;
  });
  return feedbackQueue;
}

async function handleFeedback(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" }, req.method);
  }
  const mediaType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return sendJson(res, 415, { error: "Content-Type must be application/json." });
  }
  const body = await readJsonBody(req);
  const allowedTypes = new Set(["suggestion", "bug", "other"]);
  const type = typeof body.type === "string" ? body.type.trim().toLowerCase() : "other";
  const rawMessage = typeof body.message === "string" ? body.message : "";
  if (rawMessage.includes("\0")) {
    return sendJson(res, 400, { error: "Message contains invalid characters." });
  }
  const message = rawMessage.trim();
  if (!allowedTypes.has(type)) return sendJson(res, 400, { error: "Choose a valid feedback category." });
  if (message.length < 15 || message.length > 2000) {
    return sendJson(res, 400, { error: "Message must be between 15 and 2,000 characters." });
  }
  const limit = checkRateLimit(req);
  if (!limit.allowed) {
    return sendJson(
      res,
      429,
      { error: "Too many feedback messages. Please try again later." },
      { "Retry-After": String(limit.retryAfter) }
    );
  }
  const record = {
    id: crypto.randomUUID(),
    type,
    message,
    receivedAt: new Date().toISOString(),
  };
  await persistFeedback(record);
  log("info", "Feedback received", { id: record.id, type: record.type });
  return sendJson(res, 201, { ok: true, id: record.id, message: "Feedback received. Thank you." });
}

async function serveStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET, HEAD" }, req.method);
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendJson(res, 400, { error: "Invalid URL path." });
  }
  if (decoded.includes("\\") || decoded.includes("\0") || decoded.includes("..")) {
    return sendJson(res, 400, { error: "Invalid URL path." });
  }
  const requested = decoded === "/" ? "/index.html" : decoded;
  if (!PUBLIC_FILES.has(requested)) return sendJson(res, 404, { error: "Not found." }, {}, req.method);

  const filePath = path.resolve(ROOT, `.${requested}`);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    return sendJson(res, 403, { error: "Forbidden." });
  }
  let contents;
  try {
    contents = await fs.readFile(filePath);
  } catch {
    return sendJson(res, 404, { error: "Not found." }, {}, req.method);
  }

  const extension = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME[extension] || "application/octet-stream");
  res.setHeader("Content-Length", contents.length);
  res.setHeader("Cache-Control", extension === ".html" ? "no-cache" : "public, max-age=3600");
  if (req.method === "HEAD") return res.end();
  return res.end(contents);
}

function requireGetOrHead(req, res) {
  if (req.method === "GET" || req.method === "HEAD") return true;
  sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET, HEAD" });
  return false;
}

async function route(req, res) {
  securityHeaders(res);
  if (!req.url || req.url.length > MAX_URL_LENGTH) {
    return sendJson(res, 400, { error: "Invalid request URL." });
  }
  const rawPath = req.url.split("?", 1)[0];
  let rawDecoded;
  try {
    rawDecoded = decodeURIComponent(rawPath);
  } catch {
    return sendJson(res, 400, { error: "Invalid URL path." });
  }
  if (rawDecoded.includes("..") || rawDecoded.includes("\\") || rawDecoded.includes("\0")) {
    return sendJson(res, 400, { error: "Invalid URL path." });
  }
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return sendJson(res, 400, { error: "Invalid request URL." });
  }

  try {
    if (url.pathname === "/api/health") {
      if (!requireGetOrHead(req, res)) return;
      return sendJson(
        res,
        200,
        { ok: true, service: "chez-haruo-website", uptimeSeconds: Math.floor(process.uptime()), timestamp: new Date().toISOString() },
        {},
        req.method
      );
    }
    if (url.pathname === "/api/project") {
      if (!requireGetOrHead(req, res)) return;
      const data = await projectInfo();
      return sendJson(res, 200, data, {}, req.method);
    }
    if (url.pathname === "/api/releases/latest") {
      if (!requireGetOrHead(req, res)) return;
      const data = await latestRelease();
      return sendJson(res, 200, data, {}, req.method);
    }
    if (url.pathname === "/api/feedback") {
      return await handleFeedback(req, res);
    }
    if (url.pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "API route not found." }, {}, req.method);
    }
    return await serveStatic(req, res, url.pathname);
  } catch (error) {
    const status = error.status || 502;
    log("error", "Request failed", { path: url.pathname, status, reason: error.message });
    const extra = error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {};
    if (!res.headersSent) {
      return sendJson(
        res,
        status,
        { error: status >= 500 ? "The server could not complete that request." : error.message },
        extra,
        req.method
      );
    }
    res.destroy();
  }
}

async function start() {
  if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
    throw new Error(`Invalid PORT value: ${process.env.PORT}`);
  }
  try {
    const raw = await fs.readFile(FEEDBACK_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) feedbackRecords = parsed;
  } catch (error) {
    if (error.code !== "ENOENT") {
      log("warn", "Feedback store could not be loaded; starting empty", { reason: error.message });
    }
  }

  const server = http.createServer((req, res) => {
    void route(req, res);
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.on("error", error => {
    const reason = error.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Set PORT to another number.` : error.message;
    log("fatal", "Server startup failed", { reason });
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    log("info", "Chez Haruo website server listening", { host: HOST, port: PORT, feedbackFile: FEEDBACK_FILE });
  });

  const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    log("info", "Shutting down", { signal });
    const forceTimer = setTimeout(() => process.exit(1), 10_000);
    forceTimer.unref();
    server.close(async () => {
      await feedbackQueue.catch(() => {});
      process.exit(0);
    });
    if (typeof server.closeIdleConnections === "function") {
      server.closeIdleConnections();
    }
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(error => {
  log("fatal", "Server startup failed", { reason: error.message });
  process.exit(1);
});
