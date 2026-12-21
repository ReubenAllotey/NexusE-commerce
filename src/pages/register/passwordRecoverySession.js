export const INVALID_RESET_MESSAGE = "This password reset link is invalid or has expired. Please request a new one.";

export async function restorePasswordRecoverySession({ url, client, exchangeClient, clearUrl }) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");
  const hasError = url.searchParams.has("error") || hash.has("error");
  const hasRecoveryPayload = Boolean(code || tokenHash || accessToken || refreshToken || hasError);
  if (hasRecoveryPayload) clearUrl();
  if (hasError) throw new Error(INVALID_RESET_MESSAGE);

  let result;
  if (code) {
    // PKCE needs the original browser verifier. After exchanging a recovery
    // code, move the returned session into the isolated recovery client.
    const exchange = await exchangeClient.auth.exchangeCodeForSession(code);
    const session = exchange.data?.session;
    if (exchange.error || !session || exchange.data?.redirectType !== "recovery") {
      throw exchange.error || new Error(INVALID_RESET_MESSAGE);
    }
    result = await client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  } else if (accessToken && refreshToken && hash.get("type") === "recovery") {
    result = await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  } else if (tokenHash && url.searchParams.get("type") === "recovery") {
    result = await client.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
  } else {
    throw new Error(INVALID_RESET_MESSAGE);
  }
  if (result.error || !result.data?.session) throw result.error || new Error(INVALID_RESET_MESSAGE);
  const session = result.data.session;
  if (!session.access_token || !session.user?.id) throw new Error(INVALID_RESET_MESSAGE);
  const verified = await client.auth.getUser(session.access_token);
  if (verified.error || verified.data?.user?.id !== session.user?.id) {
    throw verified.error || new Error(INVALID_RESET_MESSAGE);
  }
  return session;
}

export async function requirePasswordRecoverySession(client, expectedUserId) {
  const { data, error } = await client.auth.getSession();
  const session = data?.session;
  if (error || !expectedUserId || !session?.access_token || session.user?.id !== expectedUserId) {
    throw error || new Error(INVALID_RESET_MESSAGE);
  }
  const verified = await client.auth.getUser(session.access_token);
  if (verified.error || verified.data?.user?.id !== expectedUserId) {
    throw verified.error || new Error(INVALID_RESET_MESSAGE);
  }
  return session;
}
