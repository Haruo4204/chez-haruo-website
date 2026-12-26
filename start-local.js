"use strict";
// Runs the site on this PC only, on the first free port from 3000, and opens it in the browser.
const net = require("node:net");
const { spawn } = require("node:child_process");

const isFree = (port, host) =>
  new Promise(resolve => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });

(async () => {
  let port = 3000;
  // Windows lets 127.0.0.1 share a port with a 0.0.0.0 listener, so check both.
  while (!((await isFree(port, "0.0.0.0")) && (await isFree(port, "127.0.0.1")))) {
    port++;
    if (port > 3050) throw new Error("No free port between 3000 and 3050.");
  }
  process.env.PORT = String(port);
  process.env.HOST = "127.0.0.1";
  require("./server.js");

  const url = `http://127.0.0.1:${port}`;
  console.log(`\nChez Haruo website: ${url}\nClose this window to stop it.\n`);
  if (process.platform === "win32" && !process.env.NO_OPEN) {
    setTimeout(() => spawn("explorer.exe", [url], { stdio: "ignore", detached: true }).unref(), 500);
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
