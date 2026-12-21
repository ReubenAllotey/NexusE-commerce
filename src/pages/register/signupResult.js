export const EXISTING_ACCOUNT_MESSAGE = "An account already exists with this email. Please log in or reset your password.";

// Supabase may return an obfuscated user with no identities for an already
// confirmed account instead of returning a duplicate-registration error.
// Do not query private account records or add a public email lookup endpoint.
export function isExistingSignupAccount(data, error) {
  return ["user_already_exists", "email_exists"].includes(error?.code) ||
    /^(user already registered|user already exists|email already (?:registered|exists))\.?$/i.test(String(error?.message ?? "").trim()) ||
    (!error && !data?.session && Array.isArray(data?.user?.identities) && data.user.identities.length === 0);
}

export function signupErrorMessage(error, fallback) {
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return "Too many requests. Please wait before requesting another verification code.";
  }
  if (error?.code === "email_address_not_authorized" || /error sending (?:confirmation|verification) email|smtp/i.test(error?.message ?? "")) {
    return "We couldn't send your verification email right now. Please try again later or contact support.";
  }
  return error?.message || fallback;
}
