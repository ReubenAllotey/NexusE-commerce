import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { createDatabaseAvailability } from "./services/databaseAvailability.js";
import { createAutomaticRefreshPolicy } from "../src/shared/automaticRefreshPolicy.js";

test("database quota/rate/service failures trigger bounded passive cooldown", async () => {
  let time = 0, status = 402, calls = 0;
  const monitor = createDatabaseAvailability({ now: () => time, fetchImpl: async () => { calls++; return new Response(null,{status}); } });
  assert.equal(monitor.retryAfterMs(), 0);
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 60_000);
  time = 1000;
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 59_000);
  status = 200;
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 59_000);
  time = 60_000; status = 402;
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 120_000);
  time = 180_000; status = 200;
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 0);
  status = 429;
  await monitor.fetch("https://example.test/rest/v1/orders");
  assert.equal(monitor.retryAfterMs(), 30_000);
  assert.equal(calls, 6);
});

test("auth-specific limits and ordinary DB validation errors do not pause checkout", async () => {
  let status = 429;
  const monitor = createDatabaseAvailability({fetchImpl: async () => new Response(null,{status})});
  await monitor.fetch("https://example.test/auth/v1/token");
  status = 400;
  await monitor.fetch("https://example.test/rest/v1/rpc/create");
  assert.equal(monitor.retryAfterMs(), 0);
});

test("visibility refreshes are throttled; failures back off and success resets", () => {
  let time = 0;
  const policy = createAutomaticRefreshPolicy({ now: () => time });
  assert.equal(policy.canRefresh(), true);
  policy.started(); time = 500; policy.finished(true);
  assert.equal(policy.canRefresh(), false);
  time = 90_000; assert.equal(policy.canRefresh(), true);
  policy.started(); policy.finished(false);
  time = 180_000; assert.equal(policy.canRefresh(), false);
  time = 270_000; assert.equal(policy.canRefresh(), true);
  policy.started(); policy.finished(false);
  time = 629_999; assert.equal(policy.canRefresh(), false);
  time = 630_000; assert.equal(policy.canRefresh(), true);
  policy.started(); policy.finished(true);
  time = 720_000; assert.equal(policy.canRefresh(), true);
});

test("actual payment routes return retryable failures and never initialize Paystack during observed quota denial", async () => {
  const originalFetch = globalThis.fetch;
  const previous = {...process.env};
  const secret = "fake-test-secret";
  Object.assign(process.env,{NEXUS_DISABLE_LISTEN:"1",DATABASE_RESET_MODE:"false",SUPABASE_URL:"https://test-db.example",SUPABASE_SERVICE_ROLE_KEY:"fake-test-role",PAYSTACK_SECRET_KEY:secret,EMAIL_QUEUE_WORKER_SECRET:"test-worker-secret"});
  let dbCalls=0, providerCalls=0;
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input.url ?? String(input);
    if (url.startsWith("https://test-db.example/")) {
      dbCalls++;
      return Response.json({message:"quota exceeded"}, {status:402});
    }
    providerCalls++;
    throw new Error("Unexpected external request");
  };
  let server;
  const request = (path, method="GET", body="", headers={}) => new Promise((resolve,reject)=>{
    const req=http.request({hostname:"127.0.0.1",port:server.address().port,path,method,headers:{...headers,"Content-Length":Buffer.byteLength(body)}},res=>{
      let data="";res.on("data",chunk=>data+=chunk);res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(data)}));
    });
    req.on("error",reject);req.end(body);
  });
  try {
    const {createHttpServer}=await import("../server.js?egress-protection-test");
    server=createHttpServer();
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const payload=JSON.stringify({event:"charge.success",data:{reference:"test-ref",status:"success"}});
    const signature=crypto.createHmac("sha512",secret).update(payload).digest("hex");
    const webhook=await request("/api/paystack/webhook","POST",payload,{"x-paystack-signature":signature});
    assert.equal(webhook.status,503);
    assert.equal(webhook.body.ok,false);
    const before=dbCalls;
    const init=await request("/api/paystack/initialize","POST","{}");
    assert.equal(init.status,503);
    assert.equal(init.body.code,"checkout_temporarily_unavailable");
    assert.ok(Number(init.headers["retry-after"])>0);
    assert.equal(dbCalls,before);
    const unauthorizedWorker=await request("/internal/email-queue/worker","POST");
    assert.equal(unauthorizedWorker.status,401);
    const worker=await request("/internal/email-queue/worker","POST","",{"Authorization":"Bearer test-worker-secret"});
    assert.equal(worker.status,503);
    assert.equal(worker.body.code,"database_retry_later");
    assert.equal(dbCalls,before,"deferred worker must not claim any work");
    const verify=await request("/api/paystack/verify/test-ref");
    assert.equal(verify.status,503);
    assert.match(verify.body.message,/Do not pay again/);
    assert.ok(dbCalls>before,"verification must still attempt recovery");
    assert.equal(providerCalls,0);
  } finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    globalThis.fetch=originalFetch;
    for(const key of Object.keys(process.env)) if(!(key in previous)) delete process.env[key];
    Object.assign(process.env,previous);
  }
});
