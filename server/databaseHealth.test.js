import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createDatabaseAvailability } from "./services/databaseAvailability.js";
import { createWorkerActivity } from "./services/workerActivity.js";
import { calculateEgressReading, summarizeDiagnostics } from "../src/shared/databaseHealth.js";

test("billing readings are independent of request counters and use verified input dates", () => {
  const now = new Date("2026-12-25T13:00:00Z");
  const quota = calculateEgressReading({ usedGb:"4.6", limitGb:"5", resetDate:"2027-01-13" }, now);
  assert.equal(quota.percent, 92);
  assert.equal(quota.level, "watch");
  assert.equal(quota.days, 19);
  assert.ok(Math.abs(quota.dailyMb - 400/19) < 0.0001);
  assert.equal(calculateEgressReading({ usedGb:"5.01", limitGb:"5", resetDate:"2027-01-13" }, now).level, "exhausted");
  assert.equal(calculateEgressReading({ usedGb:"4.9", limitGb:"5", resetDate:"2027-01-13" }, now).level, "critical");
  assert.equal(calculateEgressReading({ usedGb:"4.75", limitGb:"5", resetDate:"2027-01-13" }, now).level, "high");
  assert.equal(calculateEgressReading({ usedGb:"4.6", limitGb:"5", resetDate:"2026-12-25" }, now).dailyMb, null);
  for (const bad of [{usedGb:"-1"}, {usedGb:""}, {limitGb:"0"}, {resetDate:"2027-02-30"}]) {
    assert.equal(calculateEgressReading({ usedGb:"4.6", limitGb:"5", resetDate:"2027-01-13", ...bad }, now), null);
  }
  assert.deepEqual(summarizeDiagnostics({buckets:{"database:GET":{requests:10,failures:2,knownResponseBytes:100,responsesWithLength:4}}}),
    {requests:10,failures:2,failureRate:20,knownResponseBytes:100,responsesWithLength:4});
});

test("passive REST observations report last result without storing path or payload", async () => {
  let time=0,status=200;
  const monitor=createDatabaseAvailability({now:()=>time,fetchImpl:async()=>{if(status===0)throw new Error("private error");return new Response(null,{status});}});
  assert.equal(monitor.snapshot().lastRest,null);
  await monitor.fetch("https://private.test/rest/v1/orders?id=secret");
  assert.equal(monitor.snapshot().lastRest.outcome,"success");
  time=1;status=402;await monitor.fetch("https://private.test/rest/v1/orders");
  assert.equal(monitor.snapshot().lastRest.status,402);
  assert.equal(monitor.snapshot().retryAfterMs,60000);
  assert.equal(monitor.snapshot().lastSuccessAt,new Date(0).toISOString());
  time=2;status=0;await assert.rejects(monitor.fetch("https://private.test/rest/v1/orders"));
  assert.equal(monitor.snapshot().lastRest.outcome,"transport_error");
  assert.doesNotMatch(JSON.stringify(monitor.snapshot()),/private|secret|orders/);
});

test("worker monitor records aggregate cycle outcomes only", () => {
  const activity=createWorkerActivity({now:()=>0});
  assert.equal(activity.snapshot().email.lastOutcome,"not_observed");
  activity.record("email","completed",3);
  activity.record("push","deferred");
  activity.record("email","recipient@example.test",4);
  assert.deepEqual(activity.snapshot().email,{lastCycleAt:new Date(0).toISOString(),lastOutcome:"completed",lastProcessed:3});
  assert.equal(activity.snapshot().push.lastProcessed,null);
  assert.doesNotMatch(JSON.stringify(activity.snapshot()),/recipient/);
});

test("health route reverifies active admin, avoids data scans, and never exposes secret values", async t => {
  const originalFetch=globalThis.fetch;
  const originalEnv={...process.env};
  Object.assign(process.env,{NEXUS_DISABLE_LISTEN:"1",DATABASE_RESET_MODE:"false",SUPABASE_URL:"https://health-db.example",SUPABASE_SERVICE_ROLE_KEY:"private-role",PAYSTACK_SECRET_KEY:"private-paystack",EMAIL_QUEUE_WORKER_SECRET:"private-worker",EMAIL_QUEUE_ENABLED:"true",PUSH_QUEUE_ENABLED:"false"});
  const calls=[];
  let role="admin",status="active",profileFail=false;
  globalThis.fetch=async (input,init)=>{
    const url=new URL(typeof input==="string"?input:input.url??String(input));
    if(url.origin!=="https://health-db.example")throw new Error("Unexpected network request");
    calls.push(url.pathname);
    if(url.pathname==="/auth/v1/user")return Response.json({id:"user-secret-id",email:"private@example.test",aud:"authenticated",role:"authenticated"});
    if(url.pathname==="/rest/v1/profiles"){
      assert.equal(url.searchParams.get("select"),"role,status");
      if(profileFail)return Response.json({message:"quota exceeded"},{status:402});
      return Response.json({role,status});
    }
    throw new Error("Unexpected DB query "+url.pathname);
  };
  let server;
  const request=(path,token="",method="GET",body="",extras={})=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:"127.0.0.1",port:server.address().port,path,method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}),"Content-Length":Buffer.byteLength(body),...extras}},res=>{
      let raw="";res.on("data",chunk=>raw+=chunk);res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(raw)}));
    });req.on("error",reject);req.end(body);
  });
  t.after(async()=>{
    if(server)await new Promise(resolve=>server.close(resolve));
    globalThis.fetch=originalFetch;
    for(const key of Object.keys(process.env))if(!(key in originalEnv))delete process.env[key];
    Object.assign(process.env,originalEnv);
  });
  const {createHttpServer}=await import("../server.js?health-test");
  server=createHttpServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const path="/api/admin/database-health";
  assert.equal((await request(path)).status,401);
  assert.equal(calls.length,0);
  role="customer";assert.equal((await request(path,"token")).status,403);
  role="admin";status="suspended";assert.equal((await request(path,"token")).status,403);
  status="active";
  let before=calls.length;
  const result=await request(path,"token");
  assert.equal(result.status,200);
  assert.equal(result.headers["cache-control"],"no-store");
  assert.deepEqual(calls.slice(before),["/auth/v1/user","/rest/v1/profiles"]);
  assert.equal(result.body.checkout,"not_blocked");
  assert.equal(result.body.workers.email.lastOutcome,"not_observed");
  assert.doesNotMatch(JSON.stringify(result.body),/private|user-secret-id|health-db|profiles/);
  profileFail=true;
  assert.equal((await request(path,"token")).status,503);
  profileFail=false;
  before=calls.length;
  const worker=await request("/internal/email-queue/worker","private-worker","POST");
  assert.equal(worker.status,503);
  assert.equal(calls.length,before);
  const restricted=await request(path,"token");
  assert.equal(restricted.body.checkout,"cooldown");
  assert.equal(restricted.body.workers.email.lastOutcome,"deferred");
  assert.equal(restricted.body.database.lastRest.outcome,"success");
  assert.ok(restricted.body.database.retryAfterMs>0);
  assert.equal(calls.length-before,2);
  role="customer";
  assert.equal((await request(path,"token")).status,403,"no cached admin permission");
});

test("database health is a protected lazy admin route, separate from dashboard order loading", async () => {
  const { readFile } = await import("node:fs/promises");
  const { adminNavItems } = await import("../src/pages/Admin/adminNavigation.js");
  const read = path => readFile(new URL(path, import.meta.url), "utf8");
  const [app, dashboard, page, layout] = await Promise.all([
    read("../src/App.jsx"),
    read("../src/pages/Admin/dashboard/adminDashboard.jsx"),
    read("../src/pages/Admin/dashboard/DatabaseHealthPage.jsx"),
    read("../src/pages/Admin/AdminLayout.jsx"),
  ]);
  assert.deepEqual(adminNavItems.filter(item => item.to === "/admin/database-health"), [
    { to: "/admin/database-health", label: "Database Health" },
  ]);
  assert.match(app, /const DatabaseHealthPage = lazy\(\(\) => import\("\.\/pages\/Admin\/dashboard\/DatabaseHealthPage"\)\)/);
  assert.match(app, /path="\/admin\/database-health"\s+element=\{adminGuard\(<DatabaseHealthPage key=\{authUser\?\.id\} \/>\)\}/);
  assert.doesNotMatch(app.match(/function routeNeedsOrders\(pathname\) \{[\s\S]*?\n\}/)[0], /database-health/);
  assert.doesNotMatch(dashboard, /DatabaseHealthPanel|DatabaseHealthPage|database-health/);
  assert.match(page, /<h1>Database Health<\/h1>/);
  assert.match(page, /<DatabaseHealthPanel\s*\/>/);
  assert.match(layout, /<AdminNavigation\s+pathname=\{location\.pathname\}\s*\/>/);
  assert.match(layout, /<AdminNavigation\s+pathname=\{location\.pathname\}\s+mobile/);
});
