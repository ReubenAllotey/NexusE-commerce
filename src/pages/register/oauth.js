import { supabase } from "../../lib/supabaseClient";

const OAUTH_RETURN_CONTEXT_KEY = "nexus.oauthReturnContext";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function getSafeReturnTo(value) {
  const candidate = String(value ?? "").trim();

  if (!candidate.startsWith("/") || candidate.startsWith("//")) {
    return "";
  }

  try {
    const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(candidate, origin);
    if (parsed.origin !== origin) {
      return "";
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "";
  }
}

export function saveOAuthReturnContext(location) {
  if (typeof window === "undefined") {
    return;
  }

  const returnTo = getSafeReturnTo(location?.state?.returnTo);
  const returnState = isPlainObject(location?.state?.returnState)
    ? location.state.returnState
    : undefined;

  if (!returnTo) {
    window.sessionStorage.removeItem(OAUTH_RETURN_CONTEXT_KEY);
    return;
  }

  window.sessionStorage.setItem(
    OAUTH_RETURN_CONTEXT_KEY,
    JSON.stringify({ returnTo, returnState }),
  );
}

export function consumeOAuthReturnContext(location) {
  const locationReturnTo = getSafeReturnTo(location?.state?.returnTo);
  const locationReturnState = isPlainObject(location?.state?.returnState)
    ? location.state.returnState
    : undefined;
  let stored = {};

  if (typeof window !== "undefined") {
    try {
      stored = JSON.parse(window.sessionStorage.getItem(OAUTH_RETURN_CONTEXT_KEY) || "{}");
    } catch {
      stored = {};
    }

    window.sessionStorage.removeItem(OAUTH_RETURN_CONTEXT_KEY);
  }

  const returnTo = locationReturnTo || getSafeReturnTo(stored.returnTo);
  return {
    returnTo,
    returnState: locationReturnState || (isPlainObject(stored.returnState) ? stored.returnState : undefined),
  };
}

export function getOAuthRedirectUrl() {
  return `${window.location.origin}/register/login?oauth=1`;
}

export async function loadOAuthProfile(session) {
  const sessionUser = session?.user;
  if (!sessionUser?.id) {
    throw new Error("Unable to restore the Google session. Please try again.");
  }

  const metadata = sessionUser.user_metadata ?? {};
  const metadataName = String(metadata.full_name ?? metadata.name ?? "").trim();
  const metadataPhoto = String(metadata.avatar_url ?? metadata.picture ?? "").trim();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select(
      "id, full_name, email, phone_number, photo_url, date_of_birth, gender, role, account_type, status, must_change_password, created_at, updated_at",
    )
    .eq("id", sessionUser.id)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!profile) {
    throw new Error("Your account was authenticated, but the customer profile is unavailable.");
  }

  if (profile.role === "admin") {
    return profile;
  }

  const updates = {};
  if (!String(profile.full_name ?? "").trim() && metadataName) {
    updates.full_name = metadataName;
  }
  if (!String(profile.photo_url ?? "").trim() && metadataPhoto) {
    updates.photo_url = metadataPhoto;
  }

  if (!Object.keys(updates).length) {
    return profile;
  }

  const { data: updatedProfile, error: updateError } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", sessionUser.id)
    .select(
      "id, full_name, email, phone_number, photo_url, date_of_birth, gender, role, account_type, status, must_change_password, created_at, updated_at",
    )
    .maybeSingle();

  if (updateError) {
    throw updateError;
  }

  return updatedProfile || { ...profile, ...updates };
}

export function getOAuthError(location) {
  const params = new URLSearchParams(location?.search ?? "");
  const error = params.get("error");
  const description = params.get("error_description");

  if (!error && !description) {
    return "";
  }

  return description || "Google sign-in was cancelled or could not be completed.";
}

export { OAUTH_RETURN_CONTEXT_KEY };
