import test from "node:test";
import assert from "node:assert/strict";
import { completeGuestActivation } from "../src/lib/guestActivation.js";

const session = { user: { id: "customer-1" }, access_token: "test-token" };
function fixture({ profile = {}, current = session, result, blocked = false } = {}) {
  const row = { id: session.user.id, account_type: "guest", role: "customer", status: "active", must_change_password: true, ...profile };
  const calls = [];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }),
    auth: { getSession: async () => ({ data: { session: current } }) },
    rpc: async (name) => { calls.push(name); return result ?? { data: { ...row, must_change_password: false } }; },
  };
  return { calls, run: () => completeGuestActivation(client, session, async () => { if (blocked) throw Error("maintenance"); }) };
}
test("verified guest activation persists cleared requirement", async () => {
  const f = fixture(); assert.equal((await f.run()).must_change_password, false);
  assert.deepEqual(f.calls, ["clear_profile_password_requirement"]);
});
test("already activated and non-guest accounts do not call RPC", async () => {
  for (const profile of [{must_change_password:false}, {account_type:"registered"}, {status:"inactive"}, {role:"admin"}]) {
    const f = fixture({profile}); await f.run(); assert.deepEqual(f.calls, []);
  }
});
test("wrong or changed session and maintenance block activation", async () => {
  for (const options of [{current:{...session, user:{id:"other"}}}, {blocked:true}]) {
    const f = fixture(options); await assert.rejects(f.run()); assert.deepEqual(f.calls, []);
  }
});
test("RPC errors and unconfirmed profile do not report success", async () => {
  for (const result of [{error:{code:"42501"}}, {data:{id:"other",must_change_password:false}}, {data:{id:session.user.id,must_change_password:true}}]) {
    const f = fixture({result}); await assert.rejects(f.run(), /guest activation failed/);
  }
});
