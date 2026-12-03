import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

process.env.NEXUS_DISABLE_LISTEN = "1";
process.env.DATABASE_RESET_MODE = "true";

const { createHttpServer } = await import(`../server.js?database-reset-mode=${Date.now()}`);

function request(server, pathname, method = "GET") {
  return new Promise((resolve, reject) => {
    const address = server.address();
    const req = http.request({ hostname: "127.0.0.1", port: address.port, path: pathname, method }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("database reset mode reports its state and blocks customer writes and webhooks", async () => {
  const server = createHttpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const state = await request(server, "/api/runtime/database-reset-mode");
    assert.equal(state.statusCode, 200);
    assert.equal(JSON.parse(state.body).databaseResetMode, true);
    assert.equal((await request(server, "/api/paystack/initialize", "POST")).statusCode, 503);
    assert.equal((await request(server, "/api/paystack/webhook", "POST")).statusCode, 503);
    assert.notEqual((await request(server, "/api/payments/shipping-balance")).body.includes("database_reset_mode"), true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("disabled database reset mode leaves normal webhook routing unchanged", async () => {
  process.env.DATABASE_RESET_MODE = "false";
  const server = createHttpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const state = await request(server, "/api/runtime/database-reset-mode");
    assert.equal(state.statusCode, 200);
    assert.equal(JSON.parse(state.body).databaseResetMode, false);
    assert.notEqual((await request(server, "/api/paystack/webhook", "POST")).statusCode, 503);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
