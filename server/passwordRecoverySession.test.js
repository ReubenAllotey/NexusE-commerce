import assert from "node:assert/strict";
import test from "node:test";
import { requirePasswordRecoverySession, restorePasswordRecoverySession } from "../src/pages/register/passwordRecoverySession.js";

const session = { access_token: "test-access", refresh_token: "test-refresh", user: { id: "recovery-user" } };
function fixture() {
  const calls = [];
  const client = { auth: {
    setSession: async (tokens) => { calls.push(["set", tokens]); return { data: { session } }; },
    verifyOtp: async (args) => { calls.push(["otp", args.type]); return { data: { session } }; },
    getUser: async (token) => { calls.push(["user", token]); return { data: { user: session.user } }; },
    getSession: async () => ({ data: { session } }),
  } };
  const exchangeClient = { auth: { exchangeCodeForSession: async () => ({ data: { session, redirectType: "recovery" } }) } };
  const restore = (path) => restorePasswordRecoverySession({ url: new URL(`https://example.com${path}`), client, exchangeClient, clearUrl: () => calls.push(["clear"]) });
  return { client, exchangeClient, restore, calls };
}

test("recovery token payload uses isolated client and verifies owner after stripping URL", async () => {
  const { restore, calls } = fixture();
  assert.equal(await restore("/account/set-password#access_token=mock&refresh_token=mock&type=recovery"), session);
  assert.deepEqual(calls.map(([name]) => name), ["clear", "set", "user"]);
});

test("token hash and PKCE recovery payloads are supported", async () => {
  const { restore } = fixture();
  assert.equal(await restore("/account/set-password?token_hash=mock&type=recovery"), session);
  assert.equal(await restore("/account/set-password?code=mock"), session);
});

test("plain routes, non-recovery tokens, expired links and non-recovery PKCE are rejected", async () => {
  const { restore, exchangeClient, calls } = fixture();
  await assert.rejects(restore("/account/set-password"), /invalid or has expired/);
  await assert.rejects(restore("/account/set-password#access_token=mock&refresh_token=mock&type=signup"), /invalid or has expired/);
  await assert.rejects(restore("/account/set-password#error=access_denied"), /invalid or has expired/);
  exchangeClient.auth.exchangeCodeForSession = async () => ({ data: { session, redirectType: null } });
  await assert.rejects(restore("/account/set-password?code=mock"), /invalid or has expired/);
  assert.equal(calls.some(([name]) => name === "set"), false);
});

test("save refuses missing or different sessions, including a mismatched verified identity", async () => {
  const { client } = fixture();
  assert.equal(await requirePasswordRecoverySession(client, session.user.id), session);
  await assert.rejects(requirePasswordRecoverySession(client, "other-user"), /invalid or has expired/);
  client.auth.getUser = async () => ({ data: { user: { id: "other-user" } } });
  await assert.rejects(requirePasswordRecoverySession(client, session.user.id), /invalid or has expired/);
  client.auth.getSession = async () => ({ data: { session: null } });
  await assert.rejects(requirePasswordRecoverySession(client, session.user.id), /invalid or has expired/);
});
