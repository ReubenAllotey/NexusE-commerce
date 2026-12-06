import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { completeGuestActivation } from "../../lib/guestActivation";
import { assertCustomerWritesEnabled } from "../../lib/databaseResetMode";

const INVALID_RESET_MESSAGE =
  "This password reset link is invalid or has expired. Please request a new one.";

let recoveryRequest;

function restoreRecoverySession() {
  if (recoveryRequest) return recoveryRequest;
  recoveryRequest = (async () => {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    const code = url.searchParams.get("code");
    const tokenHash = url.searchParams.get("token_hash");
    const accessToken = hash.get("access_token");
    const refreshToken = hash.get("refresh_token");
    const hasError = url.searchParams.has("error") || hash.has("error");
    const hasRecoveryPayload = Boolean(code || tokenHash || accessToken || refreshToken || hasError);
    if (hasRecoveryPayload) {
      window.history.replaceState({}, document.title, "/account/set-password");
    }
    if (hasError) throw new Error(INVALID_RESET_MESSAGE);
    let result;
    if (code) {
      result = await supabase.auth.exchangeCodeForSession(code);
    } else if (accessToken && refreshToken && hash.get("type") === "recovery") {
      result = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    } else if (tokenHash && url.searchParams.get("type") === "recovery") {
      result = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
    } else {
      throw new Error(INVALID_RESET_MESSAGE);
    }
    if (result.error || !result.data?.session) throw result.error || new Error(INVALID_RESET_MESSAGE);
    const session = result.data.session;
    const verified = await supabase.auth.getUser(session.access_token);
    if (verified.error || verified.data?.user?.id !== session.user.id) {
      throw verified.error || new Error(INVALID_RESET_MESSAGE);
    }
    return session;
  })();
  return recoveryRequest;
}

function PasswordSetup() {
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(true);
  const [sessionEmail, setSessionEmail] = useState("");
  const recoveryUserId = useRef("");
  const [sessionReady, setSessionReady] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    newPassword: "",
    confirmPassword: "",
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const authPasswordUpdatedRef = useRef(false);

  useEffect(() => {
    let isMounted = true;
    void restoreRecoverySession().then((session) => {
      if (!isMounted) return;
      recoveryUserId.current = session.user.id;
      setSessionEmail(session.user.email ?? "");
      setSessionReady(true);
    }).catch(() => {
      if (isMounted) setError(INVALID_RESET_MESSAGE);
    }).finally(() => {
      if (isMounted) setIsLoading(false);
    });
    return () => { isMounted = false; };
  }, []);

  const handleChange = (event) => {
    const { name, value } = event.target;
    authPasswordUpdatedRef.current = false;
    setPasswordForm((current) => ({
      ...current,
      [name]: value,
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");

    const newPassword = passwordForm.newPassword.trim();
    const confirmPassword = passwordForm.confirmPassword.trim();

    if (!newPassword || !confirmPassword) {
      setError("Please enter and confirm your new password.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("New password and confirm password do not match.");
      return;
    }

    if (newPassword.length < 8) {
      setError("Please use a password with at least 8 characters.");
      return;
    }

    setIsSubmitting(true);

    let stage = "session";
    try {
      const { data: currentSession, error: sessionError } = await supabase.auth.getSession();
      const token = currentSession?.session?.access_token;

      if (sessionError || !token || currentSession.session.user.id !== recoveryUserId.current) {
        throw new Error(INVALID_RESET_MESSAGE);
      }

      if (!authPasswordUpdatedRef.current) {
        stage = "maintenance";
        await assertCustomerWritesEnabled();
        stage = "password";
        const { error: updateError } = await supabase.auth.updateUser({
          password: newPassword,
        });

        if (updateError && !/different from the old password/i.test(updateError.message || "")) {
          throw updateError;
        }
        authPasswordUpdatedRef.current = true;
      }

      stage = "activation";
      // Establish a fresh password-authenticated session after updating Auth.
      // Do not pass a possibly revoked recovery token to a second login.
      const { data: signedIn, error: signInError } = await supabase.auth.signInWithPassword({
        email: sessionEmail,
        password: newPassword,
      });
      if (signInError || signedIn?.session?.user?.id !== recoveryUserId.current) {
        throw new Error("Your saved password could not be confirmed. Please sign in again.");
      }
      const profile = await completeGuestActivation(supabase, signedIn.session, assertCustomerWritesEnabled);
      if (profile.must_change_password === true) throw new Error("Guest account activation is incomplete.");
      await supabase.auth.refreshSession();
      setPasswordForm({
        newPassword: "",
        confirmPassword: "",
      });
      authPasswordUpdatedRef.current = false;
      setMessage("Your password has been set successfully.");
      setTimeout(() => {
        navigate("/profile/dashboard", { replace: true });
      }, 800);
    } catch (setupError) {
      const errorMessage = String(setupError?.message || "");
      const code = String(setupError?.code || "");
      if (["weak_password", "validation_failed"].includes(code)) {
        setError("Choose a stronger password that meets the account password requirements.");
      } else if (["session_not_found", "otp_expired", "refresh_token_not_found", "bad_jwt"].includes(code) || stage === "session") {
        setError(INVALID_RESET_MESSAGE);
      } else if (code === "reauthentication_needed" || code === "reauthentication_not_valid") {
        setError("Your recovery session needs reauthentication. Request a fresh password reset link and open it before saving.");
      } else if (stage === "maintenance") {
        setError("Password changes are temporarily unavailable. Please try again shortly.");
      } else if (/different from the old password/i.test(errorMessage)) {
        setError("Choose a new password that is different from your previous password.");
      } else if (stage === "activation" && authPasswordUpdatedRef.current) {
        setError("Your password may have been updated. Sign in using your new password to finish account setup. " + (errorMessage.startsWith("Password sign-in succeeded, but guest activation failed") ? errorMessage : ""));
      } else if (authPasswordUpdatedRef.current || setupError instanceof TypeError || /failed to fetch/i.test(errorMessage)) {
        setError("Your password may have been updated, but account setup could not be confirmed. Please try again.");
      } else {
        setError("Unable to finish password setup right now. Please try again. (Password update: " + (/^[a-z_]{1,60}$/.test(code) ? code : (Number.isInteger(setupError?.status) ? String(setupError.status) : "unknown")) + ").");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-card__header">
          <p>Password setup</p>
          <h1>Create your password</h1>
          <span>Use the secure link from your email to set or reset your Nexus Import Hub password.</span>
        </div>

        {isLoading ? <div className="auth-card__notice">Loading your secure password setup session...</div> : null}

        {sessionEmail ? (
          <div className="auth-card__notice">
            Setting up password for <strong>{sessionEmail}</strong>
          </div>
        ) : null}

        {message ? <div className="auth-card__notice">{message}</div> : null}
        {error ? <p className="auth-form__error">{error}</p> : null}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            New password
            <input
              type="password"
              name="newPassword"
              placeholder="Create a secure password"
              value={passwordForm.newPassword}
              onChange={handleChange}
              autoComplete="new-password"
              disabled={isLoading || isSubmitting}
            />
          </label>
          <label>
            Confirm password
            <input
              type="password"
              name="confirmPassword"
              placeholder="Confirm your password"
              value={passwordForm.confirmPassword}
              onChange={handleChange}
              autoComplete="new-password"
              disabled={isLoading || isSubmitting}
            />
          </label>

          <button
            type="submit"
            className="auth-form__button"
            disabled={isLoading || isSubmitting || !sessionReady}
          >
            {isSubmitting ? "Saving password..." : "Save password"}
          </button>
        </form>

        <p className="auth-switch">
          Already set your password? <Link to="/register/login">Sign in</Link> · <Link to="/register/forgot-password">Request a new link</Link>
        </p>
      </section>
    </main>
  );
}

export default PasswordSetup;
