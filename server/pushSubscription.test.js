import { Buffer } from "node:buffer";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createPushClient, getPushSupport } from "../src/shared/pushSubscriptionCore.js";

const keyBytes = Uint8Array.from({ length: 65 }, (_, i) => i === 0 ? 4 : 1);
const publicKey = Buffer.from(keyBytes).toString("base64url");
const endpoint = "https://push.example.test/device";
function mockBrowser(t, { ios = false, standalone = false, permission = "granted", existing = false, stalled = false, saveOk = true, active = true, configured = true, oldKey = false } = {}) {
  const calls = [];
  let subscription;
  const makeSubscription = (key = keyBytes) => ({
    endpoint,
    options: { applicationServerKey: key.buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: "example", auth: "example" } }),
    unsubscribe: async () => { calls.push("unsubscribe-local"); subscription = null; return true; },
  });
  subscription = existing ? makeSubscription(oldKey ? new Uint8Array(65) : keyBytes) : null;
  const registration = { pushManager: {
    getSubscription: async () => subscription,
    subscribe: async () => { calls.push("subscribe-local"); return (subscription = makeSubscription()); },
  } };
  const notification = { permission, requestPermission: async () => { calls.push("permission"); return "granted"; } };
  const globals = {
    window: { isSecureContext: true, Notification: notification, PushManager: class {}, matchMedia: () => ({ matches: standalone }) },
    navigator: { userAgent: ios ? "iPhone" : "Chrome", platform: ios ? "iPhone" : "Win32", standalone, serviceWorker: {
      register: async () => { calls.push("worker-register"); return registration; },
      ready: stalled ? new Promise(() => {}) : Promise.resolve(registration),
    } },
    Notification: notification,
    fetch: async (url, options) => {
      calls.push(url);
      if (url === "/api/push/public-key") return Response.json(configured ? { ok: true, publicKey } : { ok: false, message: "Delivery is unavailable" }, { status: configured ? 200 : 503 });
      assert.equal(options.headers.Authorization, "Bearer test-token");
      if (url === "/api/push/status") return Response.json({ ok: true, active });
      if (url === "/api/push/subscribe") return Response.json({ ok: saveOk, message: "Unable to save" }, { status: saveOk ? 200 : 500 });
      return Response.json({ ok: true });
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
  }
  return { calls, client: createPushClient({ getAccessToken: async () => "test-token", timeoutMs: 40 }) };
}

test("iOS requires opening the Home Screen web app", async (t) => {
  const { client, calls } = mockBrowser(t, { ios: true });
  assert.equal(getPushSupport().needsInstall, true);
  assert.equal((await client.enablePushNotifications()).reason, "unsupported");
  assert.equal(calls.length, 0);
});

test("an installed iOS web app requests permission first and waits for server confirmation", async (t) => {
  const { client, calls } = mockBrowser(t, { ios: true, standalone: true, permission: "default" });
  assert.equal(getPushSupport().supported, true);
  assert.equal((await client.enablePushNotifications()).ok, true);
  assert.equal(calls[0], "permission");
  assert.ok(calls.indexOf("subscribe-local") < calls.indexOf("/api/push/subscribe"));
});

test("existing subscription is reused and repaired if server did not confirm", async (t) => {
  const { client, calls } = mockBrowser(t, { existing: true, active: false });
  assert.equal(await client.getPushDeviceStatus(), "reconnect");
  assert.equal((await client.enablePushNotifications()).ok, true);
  assert.ok(calls.includes("/api/push/subscribe"));
  assert.ok(!calls.includes("subscribe-local"));
});

test("server denial cannot report success", async (t) => {
  const { client } = mockBrowser(t, { saveOk: false });
  await assert.rejects(client.enablePushNotifications(), /Unable to save/);
});

test("worker timeout is actionable instead of indefinitely loading", async (t) => {
  const { client } = mockBrowser(t, { stalled: true });
  await assert.rejects(client.enablePushNotifications(), /Refresh the page/);
});

test("disabled server delivery does not create a browser subscription", async (t) => {
  const { client, calls } = mockBrowser(t, { configured: false });
  await assert.rejects(client.enablePushNotifications(), /Delivery is unavailable/);
  assert.ok(!calls.includes("subscribe-local"));
});

test("a confirmed subscription is reported enabled and disabling removes it", async (t) => {
  const { client, calls } = mockBrowser(t, { existing: true });
  assert.equal(await client.getPushDeviceStatus(), "enabled");
  await client.disablePushNotifications();
  assert.ok(calls.indexOf("/api/push/unsubscribe") < calls.indexOf("unsubscribe-local"));
  assert.equal(await client.getPushDeviceStatus(), "disabled");
});

test("changed application server key renews the old subscription", async (t) => {
  const { client, calls } = mockBrowser(t, { existing: true, oldKey: true });
  assert.equal((await client.enablePushNotifications()).ok, true);
  assert.ok(calls.indexOf("unsubscribe-local") < calls.indexOf("subscribe-local"));
});

test("denied permission does not prompt or contact the server", async (t) => {
  const { client, calls } = mockBrowser(t, { permission: "denied" });
  assert.equal(await client.getPushDeviceStatus(), "blocked");
  assert.equal((await client.enablePushNotifications()).reason, "blocked");
  assert.equal(calls.length, 0);
});

test("server status is authenticated and scoped to the caller and active endpoint", async () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const fn = source.slice(source.indexOf("async function handlePushStatus("), source.indexOf("async function handlePushSubscribe("));
  const filters = [];
  const query = { select() { return this; }, eq(...pair) { filters.push(pair); return this; }, async maybeSingle() { return { data: { id: "test-id" }, error: null }; } };
  const context = {
    getAuthenticatedUser: async () => ({ ok: false }),
    supabaseAdmin: { from: () => query }, webPushConfigured: true, isPushQueueEnabled: () => true,
    readJsonBody: async () => ({ endpoint }), normalizePayload: (v) => v, clean: (v) => v, isValidPushEndpoint: () => true,
    sendJson: (res, code, body) => Object.assign(res, { code, body }),
  };
  const handler = vm.runInNewContext(fn + "\nhandlePushStatus", context);
  const denied = {};
  await handler({}, denied);
  assert.equal(denied.code, 401);
  assert.equal(filters.length, 0);
  context.getAuthenticatedUser = async () => ({ ok: true, user: { id: "caller" } });
  const result = {};
  await handler({}, result);
  assert.equal(result.code, 200);
  assert.equal(result.body.active, true);
  assert.deepEqual(filters, [["user_id", "caller"], ["endpoint", endpoint], ["is_active", true]]);
  context.isPushQueueEnabled = () => false;
  const unavailable = {};
  await handler({}, unavailable);
  assert.equal(unavailable.code, 503);
});
