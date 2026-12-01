import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const baseUrl = process.env.VARIATION_HARNESS_URL || "http://127.0.0.1:4176/browser-tests/variation-index.html";
const cdpPort = process.env.VARIATION_HARNESS_CDP_PORT || "9239";
let nextId = 1;
function call(socket, method, params = {}) { return new Promise((resolve, reject) => { const id = nextId++; const timeout = setTimeout(() => reject(new Error(`Timed out calling ${method}`)), 10000); const listener = (event) => { const message = JSON.parse(event.data); if (message.id !== id) return; clearTimeout(timeout); socket.removeEventListener("message", listener); message.error ? reject(new Error(message.error.message)) : resolve(message.result); }; socket.addEventListener("message", listener); socket.send(JSON.stringify({ id, method, params })); }); }
async function getTargetSocket(browserSocket, targetId) { for (let attempt = 0; attempt < 60; attempt += 1) { const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json(); const target = targets.find((entry) => entry.id === targetId); if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("Timed out locating variation harness target"); }
async function scenario(browserSocket, mode, width, height, label) {
  const context = await call(browserSocket, "Target.createBrowserContext");
  const target = await call(browserSocket, "Target.createTarget", { browserContextId: context.browserContextId, url: `${baseUrl}?mode=${mode}` });
  const socket = new WebSocket(await getTargetSocket(browserSocket, target.targetId));
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  try {
    await call(socket, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600, screenWidth: width, screenHeight: height });
    await call(socket, "Page.enable"); await call(socket, "Runtime.enable");
    for (let attempt = 0; attempt < 140; attempt += 1) {
      const value = await call(socket, "Runtime.evaluate", { expression: "document.querySelector('#harness-result')?.textContent || ''", returnByValue: true });
      if (value?.result?.value) {
        const screenshot = await call(socket, "Page.captureScreenshot", { format: "png" });
        const screenshotPath = path.join(os.tmpdir(), `nexus-variation-${label}-${mode}.png`);
        fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));
        const report = JSON.parse(value.result.value); report.screenshotPath = screenshotPath; report.viewport = { width, height }; return report;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out waiting for ${mode}`);
  } finally {
    socket.close(); await call(browserSocket, "Target.disposeBrowserContext", { browserContextId: context.browserContextId });
  }
}

const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
const browserSocket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { browserSocket.addEventListener("open", resolve, { once: true }); browserSocket.addEventListener("error", reject, { once: true }); });
try {
  const reports = [];
  for (const [mode, width, height, label] of [["editor", 1440, 900, "desktop"], ["editor", 768, 1024, "tablet"], ["editor", 390, 844, "mobile"], ["product", 1440, 900, "desktop"], ["product", 390, 844, "mobile"]]) reports.push(await scenario(browserSocket, mode, width, height, label));
  console.log(JSON.stringify({ reports }, null, 2));
  if (reports.some((report) => report.results?.some((result) => !result.passed))) process.exitCode = 1;
} finally { browserSocket.close(); }
