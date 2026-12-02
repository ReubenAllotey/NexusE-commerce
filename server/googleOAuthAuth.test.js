import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const oauthSource = fs.readFileSync(new URL("../src/pages/register/oauth.js", import.meta.url), "utf8");
const loginSource = fs.readFileSync(new URL("../src/pages/register/login.jsx", import.meta.url), "utf8");
const signupSource = fs.readFileSync(new URL("../src/pages/register/signup.jsx", import.meta.url), "utf8");
const clientSource = fs.readFileSync(new URL("../src/lib/supabaseClient.js", import.meta.url), "utf8");

test("Google OAuth uses a same-origin callback and preserves only safe internal return paths", () => {
  assert.match(oauthSource, /startsWith\("\/\/"\)/);
  assert.match(oauthSource, /parsed\.origin !== origin/);
  assert.match(loginSource, /provider: "google"/);
  assert.match(signupSource, /provider: "google"/);
  assert.match(loginSource, /getOAuthRedirectUrl\(\)/);
  assert.doesNotMatch(loginSource, /provider: "facebook"/);
  assert.doesNotMatch(signupSource, /provider: "facebook"/);
});

test("Google profile synchronization cannot promote a user or create a duplicate profile", () => {
  assert.match(oauthSource, /if \(profile\.role === "admin"\)/);
  assert.match(oauthSource, /\.eq\("id", sessionUser\.id\)/);
  assert.match(oauthSource, /photo_url/);
  assert.doesNotMatch(oauthSource, /updates\.role\s*=/);
  assert.doesNotMatch(oauthSource, /insert\s*\(/);
});

test("OAuth callback consumes return context and does not loop", () => {
  assert.match(loginSource, /oauthHandledRef/);
  assert.match(loginSource, /consumeOAuthReturnContext\(location\)/);
  assert.match(signupSource, /consumeOAuthReturnContext\(location\)/);
  assert.match(oauthSource, /removeItem\(OAUTH_RETURN_CONTEXT_KEY\)/);
});

test("Remember me selects the Supabase auth storage scope", () => {
  assert.match(clientSource, /sessionStorage/);
  assert.match(clientSource, /localStorage/);
  assert.match(loginSource, /setRememberSession\(rememberMe\)/);
});

test("the installed Supabase client exposes OAuth and the fallback reports configuration errors", async () => {
  const client = createClient("https://example.supabase.co", "test-anon-key");
  assert.equal(typeof client.auth.signInWithOAuth, "function");
  assert.match(clientSource, /signInWithOAuth: async/);
  assert.match(clientSource, /Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY/);
});
