// Call only after signInWithPassword succeeds, never on OAuth or recovery-link
// authentication alone. The existing RPC is scoped to auth.uid().
export async function completeGuestActivation(client, session, checkWrites) {
  const id = session?.user?.id;
  if (!id || !session.access_token) throw new Error("Password sign-in could not be verified.");
  const { data: profile, error } = await client.from("profiles")
    .select("id, full_name, email, phone_number, photo_url, date_of_birth, gender, role, account_type, status, must_change_password, created_at, updated_at")
    .eq("id", id).maybeSingle();
  if (error || !profile || profile.id !== id) throw new Error("Your profile could not be verified.");
  if (profile.must_change_password !== true) return profile;
  if (profile.account_type !== "guest" || profile.role !== "customer" || profile.status !== "active") {
    return profile;
  }
  await checkWrites();
  const { data: current, error: sessionError } = await client.auth.getSession();
  if (sessionError || current?.session?.user?.id !== id || current.session.access_token !== session.access_token) {
    throw new Error("Your sign-in session changed. Please sign in again.");
  }
  const result = await client.rpc("clear_profile_password_requirement");
  if (result.error || result.data?.id !== id || result.data?.must_change_password !== false) {
    const code = String(result.error?.code || "");
    throw new Error("Password sign-in succeeded, but guest activation failed (" + (/^[a-zA-Z0-9_]{1,40}$/.test(code) ? code : "profile_not_confirmed") + ").");
  }
  return { ...profile, ...result.data };
}
