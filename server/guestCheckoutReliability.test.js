import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const source=fs.readFileSync(new URL("../server.js",import.meta.url),"utf8");
const sql=fs.readFileSync(new URL("../supabase/migrations/20261221_0084_guest_checkout_reliability.sql",import.meta.url),"utf8");

function fn(name,next) {
  const start=source.indexOf(name),end=source.indexOf(next,start+name.length);
  assert.ok(start>=0 && end>start);
  return source.slice(start,end);
}
function callbackHarness({persisted=true,account={ok:true,skipped:true,reason:"existing_registered_account"},token="correct",amount=10000,syncError=false}={}) {
  const calls=[];
  const payment={id:"payment",order_id:"order",user_id:null,payment_purpose:"order",provider_reference:"reference",status:persisted?"successful":"pending",amount:100,amount_minor:10000,currency:"GHS"};
  const order={id:"order",customer_email:"customer@example.invalid",guest_email:"customer@example.invalid"};
  const c={
    paystackSecret:"test",supabaseAdmin:{},clean:v=>String(v??"").trim(),
    getPaymentByReference:async()=>payment,
    getGuestCheckoutCookieToken:()=>"",
    verifyGuestCheckoutAccessToken:(t,r,o)=>t==="correct"&&r==="reference"&&o==="order",
    verifyOrderPaymentReminderToken:()=>false,verifyShippingPaymentReminderToken:()=>false,
    fetch:async()=>{calls.push("provider");return {ok:true,json:async()=>({status:true,data:{status:"success",reference:"reference",amount,currency:"GHS",metadata:{guestCheckout:true,paymentPurpose:"order"}}})}},
    getReceiptPaymentPurpose:p=>p.payment_purpose,
    updatePaymentRow:async(id,patch)=>{calls.push("persist");Object.assign(payment,patch);return payment},
    syncCheckoutPaymentStatus:async()=>{calls.push("sync");if(syncError)throw new Error("test outage")},
    loadOrderBundle:async()=>({ok:true,order,items:[]}),
    recordPaymentEvent:async()=>calls.push("event"),
    ensureOrderConfirmationNotification:async()=>{calls.push("confirmation");return {ok:true}},
    reconcileGuestAccountSetupForOrder:async()=>{calls.push("account");return account},
    mapOrderBundle:(order,items)=>({order,items}),
    sendJson:(_res,status,body)=>{c.response={status,body}},
    console:{error:()=>{}},
  };
  const code=fn("function normalizePaymentStatus(","function ",) + "\n"
    +fn("function normalizePaystackPaymentPurpose(","function parsePaystackMetadata(")+"\n"
    +fn("function parsePaystackMetadata(","function validatePaystackSuccessfulTransaction(")+"\n"
    +fn("function validatePaystackSuccessfulTransaction(","function mapReceiptListItem(")+"\n"
    +fn("async function handleVerify(","function isSuccessfulPayment(")+"\nhandleVerify";
  const run=vm.runInNewContext(code,c);
  return {calls,async run(){await run({headers:{"x-guest-checkout-token":token}},{},"reference");return c.response}};
}

test("webhook-first payment succeeds for a registered customer without consulting Paystack again",async()=>{
  const h=callbackHarness();const result=await h.run();
  assert.equal(result.status,200);assert.equal(result.body.data.status,"success");assert.equal(result.body.existingAccount,true);
  assert.deepEqual(h.calls,["sync","confirmation","account"]);
});
test("account failure cannot turn a verified guest payment into a checkout failure",async()=>{
  const h=callbackHarness({persisted:false,account:{ok:false}});
  const result=await h.run();assert.equal(result.status,200);assert.equal(result.body.accountSetupPending,true);
  assert.deepEqual(h.calls,["provider","persist","sync","event","confirmation","account"]);
});
test("incorrect amount and token cannot grant guest payment access",async()=>{
  const a=callbackHarness({persisted:false,amount:1});assert.equal((await a.run()).status,400);assert.deepEqual(a.calls,["provider"]);
  const b=callbackHarness({token:"wrong"});assert.equal((await b.run()).status,401);assert.deepEqual(b.calls,[]);
});
test("synchronization failure preserves verified payment status for recovery",async()=>{
  const h=callbackHarness({persisted:false,syncError:true});const result=await h.run();
  assert.equal(result.status,503);assert.equal(result.body.paymentVerified,true);assert.equal(result.body.orderSynchronization,"pending");
  assert.deepEqual(h.calls,["provider","persist","sync"]);
});
test("new settlement is atomic, locks checkout group and ignores already-paid shipping on replay",()=>{
  assert.match(sql,/create function public\.settle_paid_guest_checkout/);
  assert.match(sql,/pg_advisory_xact_lock\(hashtextextended\(coalesce\(anchor.checkout_group_id,anchor.id\)/);
  assert.match(sql,/if not exists\(select 1 from public.orders where id=any\(ids\) and payment_status<>'paid'\) then return true/);
  assert.match(sql,/payment_purpose='order' and status='successful'/);
  assert.match(sql,/for o in select \* from public.orders where id=any\(ids\) and payment_status<>'paid'/);
  assert.match(source,/rpc\("settle_paid_guest_checkout",\{p_order_id:orderId\}\)/);
});
test("checkout reservation and guest claim RPCs have explicit permissions and ownership predicates",()=>{
  assert.match(sql,/pg_advisory_xact_lock\(hashtextextended\(p_key_hash,0\)\)/);
  assert.match(sql,/attempt.request_hash is distinct from p_request_hash/);
  assert.match(sql,/perform private.reserve_checkout_coupon/);
  assert.match(sql,/insert into public.payments[\s\S]*insert into public.guest_checkout_attempts/);
  assert.match(sql,/grant execute on function public.create_guest_checkout_attempt\([^;]+\) to service_role/);
  assert.match(sql,/u.id=uid and u.email_confirmed_at is not null/);
  assert.match(sql,/o.user_id is null and o.payment_status='paid'/);
  assert.match(sql,/lower\(btrim\(o.guest_email\)\)=e and lower\(btrim\(o.customer_email\)\)=e/);
  assert.match(sql,/grant execute on function public.claim_paid_guest_orders\(\) to authenticated/);
  assert.match(sql,/not exists\(select 1 from public.addresses where user_id=uid\)/);
});

test("purchased guest cart quantities are removed once while unrelated lines survive",()=>{
  const cartSource=fs.readFileSync(new URL("../src/shared/cartWishlistStorage.js",import.meta.url),"utf8");
  const begin=cartSource.indexOf("export function removePurchasedGuestCartLines"),end=cartSource.indexOf("export async function clearCartState",begin);
  let items=[{cartKey:"shoe:blue",quantity:3},{cartKey:"bag:red",quantity:1}];
  const markers=new Set();
  const run=vm.runInNewContext(cartSource.slice(begin,end).replace("export function","function")+"\nremovePurchasedGuestCartLines",{
    clean:v=>String(v??"").trim(),loadGuestCartDraft:()=>items,
    readSessionJson:k=>markers.has(k),writeSessionJson:k=>markers.add(k),
    saveGuestCartDraft:v=>{items=JSON.parse(JSON.stringify(v))},
    mapCartRowsToItems:v=>v,
  });
  const options={reference:"test-ref",purchasedRows:[{key:"shoe:blue",quantity:2}]};
  run(options);
  assert.deepEqual(items,[{cartKey:"shoe:blue",quantity:1},{cartKey:"bag:red",quantity:1}]);
  run(options);
  assert.deepEqual(items,[{cartKey:"shoe:blue",quantity:1},{cartKey:"bag:red",quantity:1}]);
});

test("0085 repairs the settlement column collision without changing replay or access semantics",()=>{
  const repair=fs.readFileSync(new URL("../supabase/migrations/20261221_0085_repair_guest_settlement.sql",import.meta.url),"utf8");
  assert.match(repair,/create or replace function public\.settle_paid_guest_checkout/);
  assert.match(repair,/\bv_shipping_total numeric/);
  assert.doesNotMatch(repair,/\bshipping_total numeric/);
  assert.match(repair,/into v_shipping_total,shipping_due,has_pending/);
  assert.match(repair,/when v_shipping_total>shipping_due/);
  assert.match(repair,/when v_shipping_total>0 then 'paid'/);
  const before=sql.slice(sql.indexOf("create function public.settle_paid_guest_checkout"),sql.indexOf("-- Authenticated customers")).trim();
  const after=repair.slice(repair.indexOf("create or replace function"),repair.lastIndexOf("commit;")).trim();
  assert.equal(after.replace("create or replace function","create function").replaceAll("v_shipping_total","shipping_total"),before);
});
