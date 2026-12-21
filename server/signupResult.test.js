import assert from "node:assert/strict";
import test from "node:test";
import { isExistingSignupAccount, signupErrorMessage } from "../src/pages/register/signupResult.js";

test("recognizes explicit duplicate signup errors and obfuscated existing users", () => {
  assert.equal(isExistingSignupAccount(null, { code: "user_already_exists" }), true);
  assert.equal(isExistingSignupAccount(null, { message: "User already registered" }), true);
  assert.equal(isExistingSignupAccount(null, { code: "email_exists" }), true);
  assert.equal(isExistingSignupAccount({ user: { identities: [] }, session: null }, null), true);
});

test("new or pending signup, sessions and genuine errors are not duplicates", () => {
  assert.equal(isExistingSignupAccount({ user: { identities: [{ provider: "email" }] }, session: null }, null), false);
  assert.equal(isExistingSignupAccount({ user: { identities: [] }, session: { access_token: "mock" } }, null), false);
  assert.equal(isExistingSignupAccount({ user: { identities: [] }, session: null }, { code: "over_email_send_rate_limit" }), false);
  assert.equal(isExistingSignupAccount({ user: {}, session: null }, null), false);
  assert.equal(isExistingSignupAccount(null, null), false);
});

test("email-related errors produce actionable messages without suggesting verification succeeded", () => {
  assert.match(signupErrorMessage({ code: "over_email_send_rate_limit" }, "fallback"), /wait/);
  assert.match(signupErrorMessage({ code: "email_address_not_authorized" }, "fallback"), /couldn't send/);
  assert.match(signupErrorMessage({ message: "Error sending confirmation email" }, "fallback"), /couldn't send/);
  assert.equal(signupErrorMessage({ message: "Password too short" }, "fallback"), "Password too short");
});
