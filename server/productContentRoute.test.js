import process from "node:process";
import { Buffer } from "node:buffer";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

test("product content route only calls Gemini for active administrators", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  Object.assign(process.env, { NEXUS_DISABLE_LISTEN: "1", DATABASE_RESET_MODE: "false",
    SUPABASE_URL: "https://ai-test-db.example", SUPABASE_SERVICE_ROLE_KEY: "test-role",
    GEMINI_API_KEY: "test-gemini-key", GEMINI_MODEL: "gemini-test-model",
    EMAIL_QUEUE_ENABLED: "false", PUSH_QUEUE_ENABLED: "false" });
  let role = "customer", status = "active", aiCalls = 0;
  const draft = { description: "Rice container", overview: "Rice storage container", features: ["2 litre capacity"], perks: [] };
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
    if (url.origin === "https://ai-test-db.example") {
      if (url.pathname === "/auth/v1/user") return Response.json({ id: "admin-test", email: "private@example.test", aud: "authenticated" });
      if (url.pathname === "/rest/v1/profiles") {
        assert.equal(url.searchParams.get("select"), "role,status");
        return Response.json({ role, status });
      }
    }
    if (url.href === "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent") {
      aiCalls++;
      assert.equal(init.headers["x-goog-api-key"], "test-gemini-key");
      assert.doesNotMatch(init.body, /private@example.test|test-role/);
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(draft) }] } }] });
    }
    throw new Error("Unexpected network request");
  };
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  });
  const { createHttpServer } = await import("../server.js?product-content-route-test");
  server = createHttpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const request = (token = "") => new Promise((resolve, reject) => {
    const body = JSON.stringify({ productName: "Rice container", productFacts: "2 litre capacity" });
    const req = http.request({ hostname: "127.0.0.1", port: server.address().port,
      path: "/api/admin/products/generate-content", method: "POST", headers: {
        "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      } }, (res) => {
      let raw = ""; res.on("data", (chunk) => raw += chunk);
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on("error", reject); req.end(body);
  });
  assert.equal((await request()).status, 401);
  assert.equal((await request("token")).status, 403);
  role = "admin"; status = "suspended";
  assert.equal((await request("token")).status, 403);
  assert.equal(aiCalls, 0);
  status = "active";
  assert.deepEqual(await request("token"), { status: 200, body: draft });
  assert.equal(aiCalls, 1);
});
