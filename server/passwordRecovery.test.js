import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const login = fs.readFileSync(path.join(root, "src", "pages", "register", "login.jsx"), "utf8");
const recovery = fs.readFileSync(path.join(root, "src", "pages", "register", "ForgotPassword.jsx"), "utf8");
const setup = fs.readFileSync(path.join(root, "src", "pages", "register", "PasswordSetup.jsx"), "utf8");
const recoverySession = fs.readFileSync(path.join(root, "src", "pages", "register", "passwordRecoverySession.js"), "utf8");
const supabaseClient = fs.readFileSync(path.join(root, "src", "lib", "supabaseClient.js"), "utf8");
const accountSettings = fs.readFileSync(path.join(root, "src", "pages", "Profile", "AccountSettings.jsx"), "utf8");
const app = fs.readFileSync(path.join(root, "src", "App.jsx"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

test("login links to the dedicated forgot-password route", () => {
  assert.match(login, /<Link to="\/register\/forgot-password">Forgot password\?<\/Link>/);
});

test("forgot-password requests Supabase Auth recovery with the existing setup route", () => {
  assert.match(recovery, /supabase\.auth\.resetPasswordForEmail\(normalizedEmail/);
  assert.match(recovery, /redirectTo: `\$\{window\.location\.origin\}\/account\/set-password`/);
  assert.match(recovery, /If an account exists for that email/);
});

test("forgot-password validates input, throttles resend requests, and avoids token logging", () => {
  assert.match(recovery, /RESEND_COOLDOWN_SECONDS = 60/);
  assert.match(recovery, /Please wait \$\{cooldown\} seconds/);
  assert.match(recovery, /isSubmitting \|\| cooldown > 0/);
  assert.doesNotMatch(recovery, /console\.(log|error|warn)/);
  assert.doesNotMatch(recovery, /access_token|refresh_token|token_hash/);
});

test("the existing password setup page still handles recovery payloads securely", () => {
  assert.match(recoverySession, /exchangeCodeForSession/);
  assert.match(recoverySession, /verifyOtp\([\s\S]*type: "recovery"/);
  assert.match(setup, /recoveryClientRef\.current\.auth\.updateUser\([\s\S]*password: newPassword/);
  assert.match(setup, /INVALID_RESET_MESSAGE/);
  assert.match(recoverySession, /if \(hasRecoveryPayload\) clearUrl\(\)/);
  assert.match(setup, /history\.replaceState/);
});

test("password recovery uses an isolated memory-only client and fresh mount state", () => {
  assert.match(supabaseClient, /createPasswordRecoveryClient\(\)[\s\S]*persistSession: false,[\s\S]*autoRefreshToken: false,[\s\S]*detectSessionInUrl: false/);
  assert.match(setup, /recoveryRequestRef = useRef\(null\)/);
  assert.match(setup, /requirePasswordRecoverySession\(recoveryClientRef\.current, recoveryUserId\.current\)/);
  assert.doesNotMatch(setup, /supabase\.auth\.updateUser/);
  assert.match(setup, /supabase\.auth\.signInWithPassword/);
});

test("password cleanup is idempotent for normal recovery and guarded for guest activation", () => {
  const start = server.indexOf("async function handleChangePassword");
  const end = server.indexOf("function getServerShippingAccounting", start);
  const handler = server.slice(start, end);
  assert.match(handler, /select\("id, must_change_password, account_type, role, status"\)/);
  assert.match(handler, /must_change_password !== true/);
  assert.match(handler, /verificationClient\.auth\.signInWithPassword/);
  assert.match(handler, /verified\?\.user\?\.id !== authResult\.user\.id/);
  assert.match(handler, /verificationClient\.rpc\("clear_profile_password_requirement"\)/);
  assert.doesNotMatch(handler, /\.update\(\{ must_change_password: false \}\)/);
  assert.doesNotMatch(handler, /update\(\{ must_change_password: false \}\)[\s\S]*\.eq\("id", authResult\.user\.id\)\s*\.select/);
});

test("password setup explains reused-password and network failures without exposing provider errors", () => {
  assert.match(setup, /different from your previous password/);
  assert.match(setup, /password may have been updated/);
  assert.match(accountSettings, /different from your previous password/);
  assert.match(accountSettings, /password may have been updated/);
});

test("forgot-password and guest password setup are both routed without changing signup verification", () => {
  assert.match(app, /path="\/register\/forgot-password"/);
  assert.match(app, /path="\/account\/set-password"/);
  const signup = fs.readFileSync(path.join(root, "src", "pages", "register", "signup.jsx"), "utf8");
  assert.match(signup, /supabase\.auth\.verifyOtp/);
  assert.match(signup, /type: "signup"/);
});

test("profile consumers read the persisted password requirement rather than stale auth metadata", () => {
  for (const source of [app, fs.readFileSync(path.join(root, "src/lib/guestActivation.js"), "utf8"), accountSettings]) {
    assert.match(source, /role, account_type, status, must_change_password, created_at/);
  }
  assert.match(setup, /supabase\.auth\.refreshSession\(\)/);
});

test("password setup distinguishes safe error categories and supports fresh link requests", () => {
  assert.match(setup, /weak_password/);
  assert.match(setup, /reauthentication_needed/);
  assert.match(setup, /stage === "maintenance"/);
  assert.match(setup, /Request a new link/);
});
