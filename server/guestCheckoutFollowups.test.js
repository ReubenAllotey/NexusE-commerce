import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const migration = fs.readFileSync(new URL("../supabase/migrations/20261222_0086_guest_checkout_verification_followups.sql", import.meta.url), "utf8");
const checkout = fs.readFileSync(new URL("../src/pages/payment/payment.jsx", import.meta.url), "utf8");
const code = source.slice(source.indexOf("async function recoverGuestCheckoutFollowups()"), source.indexOf("async function drainNotificationEmailQueue()"));

function harness({status="successful",settled=true,confirmation=true,account=true,confirmationThrows=false}={}) {
  const calls=[];
  const payment={id:"payment",order_id:"order",payment_purpose:"order",status};
  const supabaseAdmin={
    rpc:async(name,args)=>{
      calls.push([name,args]);
      if(name==="claim_guest_checkout_followups") return {data:[{payment_id:"payment",lease_token:"lease"}]};
      if(name==="settle_paid_guest_checkout") return {data:settled};
      if(name==="finish_guest_checkout_followup") return {data:true};
      throw new Error("Unknown RPC");
    },
    from:()=>({select:()=>({eq:()=>({single:async()=>({data:payment})})})}),
  };
  const run=vm.runInNewContext(code+"\nrecoverGuestCheckoutFollowups",{
    supabaseAdmin,clean:v=>String(v??"").trim(),console:{error:()=>{}},
    loadOrderBundle:async()=>({ok:true,order:{payment_status:"paid",status:"preorder_received"}}),
    ensureOrderConfirmationNotification:async()=>{calls.push(["confirmation"]); if(confirmationThrows)throw new Error("outage");return {ok:confirmation};},
    reconcileGuestAccountSetupForOrder:async()=>{calls.push(["account"]);return {ok:account};},
  });
  return {run,calls};
}
test("verified guest payment completes durable follow-up after both notifications are queued",async()=>{
  const h=harness(); await h.run();
  assert.deepEqual(h.calls.map(c=>c[0]),["claim_guest_checkout_followups","settle_paid_guest_checkout","confirmation","account","finish_guest_checkout_followup"]);
  assert.equal(h.calls.at(-1)[1].p_success,true);
  assert.equal(h.calls.at(-1)[1].p_lease_token,"lease");
});
test("a confirmation failure still attempts account setup and schedules retry",async()=>{
  const h=harness({confirmationThrows:true}); await h.run();
  assert.ok(h.calls.some(c=>c[0]==="account"));
  assert.equal(h.calls.at(-1)[1].p_success,false);
});
test("an unverified or unsettled payment cannot enqueue emails",async()=>{
  for(const options of [{status:"pending"},{settled:false}]){
    const h=harness(options); await h.run();
    assert.ok(!h.calls.some(c=>["confirmation","account"].includes(c[0])));
    assert.equal(h.calls.at(-1)[1].p_success,false);
  }
});
test("new guest attempts enforce verified email after previous-attempt lookup; the token is excluded from fingerprint",()=>{
  const start=source.indexOf("let attemptHashes;");
  const resume=source.indexOf("if (previous.data)",start);
  const gate=source.indexOf('code:"guest_email_verification_required"',resume);
  const create=source.indexOf('couponRpc("create_verified_guest_checkout_attempt"',gate);
  assert.ok(start<resume && resume<gate && gate<create);
  assert.match(source,/delete request\.guestCouponToken/);
  assert.match(migration,/where email=p_email and token_hash=p_token_hash and token_expires_at>now\(\)/);
  assert.match(migration,/if not exists\(select 1 from public.guest_checkout_attempts where key_hash=p_key_hash\)/);
  assert.match(checkout,/guestCouponToken,\s*\.\.\.\(validCoupon/);
});
test("recovery has service-role-only privileges, row locks, lease ownership, finite retries and unique payment keys",()=>{
  assert.match(migration,/payment_id uuid primary key/);
  assert.match(migration,/on conflict\(payment_id\) do nothing/);
  assert.match(migration,/for update skip locked/i);
  assert.match(migration,/lease_token=p_lease_token/);
  assert.match(migration,/attempts>=6 then 'failed'/);
  assert.match(migration,/revoke all on function public.claim_guest_checkout_followups\(integer\) from public,anon,authenticated,service_role/);
  assert.match(migration,/alter table public.guest_checkout_followups enable row level security/);
});
