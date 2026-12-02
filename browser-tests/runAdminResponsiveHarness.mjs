import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const baseUrl = process.env.ADMIN_RESPONSIVE_HARNESS_URL || "http://127.0.0.1:4177/browser-tests/admin-responsive-index.html";
const cdpPort = process.env.ADMIN_RESPONSIVE_HARNESS_CDP_PORT || "9240";
let nextId = 1;
function call(socket, method, params = {}) { return new Promise((resolve, reject) => { const id = nextId++; const timeout = setTimeout(() => reject(new Error(`Timed out calling ${method}`)), 10000); const listener = (event) => { const message = JSON.parse(event.data); if (message.id !== id) return; clearTimeout(timeout); socket.removeEventListener("message", listener); message.error ? reject(new Error(message.error.message)) : resolve(message.result); }; socket.addEventListener("message", listener); socket.send(JSON.stringify({ id, method, params })); }); }
async function socketForTarget(targetId) { for (let attempt = 0; attempt < 60; attempt += 1) { const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json(); const target = targets.find((entry) => entry.id === targetId); if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("Timed out locating responsive harness target"); }
async function scenario(browserSocket, mode, width, height, label) {
  const context = await call(browserSocket, "Target.createBrowserContext");
  const target = await call(browserSocket, "Target.createTarget", { browserContextId: context.browserContextId, url: `${baseUrl}?mode=${mode}` });
  const socket = new WebSocket(await socketForTarget(target.targetId));
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  try {
    await call(socket, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600, screenWidth: width, screenHeight: height });
    await call(socket, "Page.enable"); await call(socket, "Runtime.enable");
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const value = await call(socket, "Runtime.evaluate", { expression: "document.querySelector('#harness-result')?.textContent || ''", returnByValue: true });
      if (value?.result?.value) {
        const screenshot = await call(socket, "Page.captureScreenshot", { format: "png" });
        const screenshotPath = path.join(os.tmpdir(), `nexus-admin-responsive-${label}-${mode}.png`);
        fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));
        const report = JSON.parse(value.result.value); report.screenshotPath = screenshotPath; report.viewport = { width, height }; return report;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out waiting for ${mode}`);
  } finally { socket.close(); await call(browserSocket, "Target.disposeBrowserContext", { browserContextId: context.browserContextId }); }
}

const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
const browserSocket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { browserSocket.addEventListener("open", resolve, { once: true }); browserSocket.addEventListener("error", reject, { once: true }); });
try {
  const reports = [];
  for (const [mode, width, height, label] of [
    ["editor", 1440, 900, "desktop-editor"], ["editor", 1024, 900, "tablet-wide-editor"], ["editor", 768, 1024, "tablet-editor"],
    ["editor", 430, 932, "mobile-wide-editor"], ["editor", 414, 896, "mobile-editor-414"], ["editor", 390, 844, "mobile-editor-390"], ["editor", 375, 812, "mobile-editor-375"], ["editor", 360, 780, "mobile-editor-360"], ["editor", 320, 700, "mobile-editor-320"],
    ["flashy", 1440, 900, "desktop-flashy"], ["flashy", 1024, 900, "tablet-wide-flashy"], ["flashy", 768, 1024, "tablet-flashy"],
    ["flashy", 430, 932, "mobile-wide-flashy"], ["flashy", 414, 896, "mobile-flashy-414"], ["flashy", 390, 844, "mobile-flashy-390"], ["flashy", 375, 812, "mobile-flashy-375"], ["flashy", 360, 780, "mobile-flashy-360"], ["flashy", 320, 700, "mobile-flashy-320"],
  ]) reports.push(await scenario(browserSocket, mode, width, height, label));
  console.log(JSON.stringify({ reports }, null, 2));
  if (reports.some((report) => report.results?.some((result) => !result.passed))) process.exitCode = 1;
} finally { browserSocket.close(); }
