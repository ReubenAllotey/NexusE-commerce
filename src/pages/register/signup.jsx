import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { assertCustomerWritesEnabled } from "../../lib/databaseResetMode";
import { saveSessionUser } from "./authStorage";
import { EXISTING_ACCOUNT_MESSAGE, isExistingSignupAccount, signupErrorMessage } from "./signupResult";
import {
  consumeOAuthReturnContext,
  getOAuthError,
  getOAuthRedirectUrl,
  loadOAuthProfile,
  saveOAuthReturnContext,
} from "./oauth";

const VERIFICATION_CODE_LENGTH = 8;
const VERIFICATION_RESEND_SECONDS = 60;
const PENDING_VERIFICATION_EMAIL_KEY = "nexus.pendingVerificationEmail";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21.3 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.2c-.2 1-.9 2.1-1.8 2.7v2.3h2.9c1.7-1.6 3-4 3-6.7Z" fill="#4285F4" />
      <path d="M12 22c2.5 0 4.6-.8 6.2-2.1l-2.9-2.3c-.8.5-1.8.9-3.3.9-2.6 0-4.8-1.8-5.6-4.2H3.3v2.4A10 10 0 0 0 12 22Z" fill="#34A853" />
      <path d="M6.4 14.3a6 6 0 0 1 0-4.6V7.3H3.3a10 10 0 0 0 0 9.4l3.1-2.4Z" fill="#FBBC05" />
      <path d="M12 5.9c1.4 0 2.7.5 3.7 1.4l2.8-2.8A9.9 9.9 0 0 0 12 2 10 10 0 0 0 3.3 7.3l3.1 2.4A6 6 0 0 1 12 5.9Z" fill="#EA4335" />
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.8 13.9 9l5.2 1.9-5.2 1.9L12 18l-1.9-5.2L4.9 10.9 10.1 9 12 3.8Z" />
    </svg>
  );
}

function RouteIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 4.5a2.5 2.5 0 1 1 0 5A2.5 2.5 0 0 1 7 4.5Z" />
      <path d="M17 14.5a2.5 2.5 0 1 1 0 5A2.5 2.5 0 0 1 17 14.5Z" />
      <path d="M9.2 6.8h3.9c1.8 0 3.2 1.4 3.2 3.2v4.1" />
      <path d="M7 9.8v2.7c0 1.8 1.4 3.2 3.2 3.2h3.1" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.8 18 6v5.1c0 4-2.2 6.7-6 9-3.8-2.3-6-5-6-9V6l6-2.2Z" />
      <path d="M9.6 12.2 11 13.6l3.4-3.5" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5c5.6 0 9.8 4 11 7-1.2 3-5.4 7-11 7S2.2 15 1 12c1.2-3 5.4-7 11-7Z" />
      <circle cx="12" cy="12" r="3.1" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.7A3.1 3.1 0 0 0 12 15.1a3.2 3.2 0 0 0 1-.16" />
      <path d="M5.2 8.1C3.8 9.4 2.8 10.8 2 12c1.2 3 5.4 7 10 7 1 0 2-.17 3-.5" />
      <path d="M10.3 4.8C10.9 4.6 11.4 4.5 12 4.5c5.6 0 9.8 4 11 7a21 21 0 0 1-3.6 4.9" />
    </svg>
  );
}

function Signup() {
  const navigate = useNavigate();
  const location = useLocation();
  const codeInputRefs = useRef([]);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [error, setError] = useState("");
  const [existingAccount, setExistingAccount] = useState(false);
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState(() => {
    if (typeof window === "undefined") {
      return "";
    }

    return window.sessionStorage.getItem(PENDING_VERIFICATION_EMAIL_KEY) || "";
  });
  const [verificationCode, setVerificationCode] = useState(() =>
    Array.from({ length: VERIFICATION_CODE_LENGTH }, () => ""),
  );
  const [verificationError, setVerificationError] = useState("");
  const [verificationMessage, setVerificationMessage] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCountdown, setResendCountdown] = useState(0);
  const oauthHandledRef = useRef(false);
  const oauthCallbackError = getOAuthError(location);

  const handleGoogleSignup = async () => {
    setError("");
    setIsSubmitting(true);
    saveOAuthReturnContext(location);

    try {
      await assertCustomerWritesEnabled();
      const { error: providerError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: getOAuthRedirectUrl() },
      });

      if (providerError) throw providerError;
    } catch (providerError) {
      setError(providerError.message || "Unable to continue with Google sign-up right now.");
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (oauthCallbackError) {
      return;
    }

    if (oauthHandledRef.current || !new URLSearchParams(location.search).has("oauth")) {
      return;
    }

    oauthHandledRef.current = true;
    setIsSubmitting(true);
    void supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      try {
        if (sessionError) throw sessionError;
        if (!data?.session) throw new Error("Google sign-in did not return an active session.");
        const profile = await loadOAuthProfile(data.session);
        saveSessionUser(profile);
        const context = consumeOAuthReturnContext(location);
        navigate(context.returnTo || "/profile/dashboard", {
          replace: true,
          state: context.returnTo ? context.returnState : undefined,
        });
      } catch (oauthRestoreError) {
        setError(oauthRestoreError.message || "Unable to complete Google sign-in.");
      } finally {
        setIsSubmitting(false);
      }
    });
  }, [location, navigate, oauthCallbackError]);

  const completeSignupRedirect = () => {
    const requestedReturnTo = String(location.state?.returnTo ?? "");
    const returnTo = requestedReturnTo.startsWith("/") && !requestedReturnTo.startsWith("//")
      ? requestedReturnTo
      : "";
    const returnState = location.state?.returnState && typeof location.state.returnState === "object"
      ? location.state.returnState
      : undefined;

    navigate(returnTo || "/profile/dashboard", {
      replace: true,
      state: returnTo ? returnState : undefined,
    });
  };

  const verificationToken = useMemo(
    () => verificationCode.join("").trim(),
    [verificationCode],
  );
  const isVerificationComplete = verificationCode.every((digit) =>
    /^\d$/.test(digit),
  );

  useEffect(() => {
    if (!pendingVerificationEmail || resendCountdown <= 0) {
      return undefined;
    }

    const timer = window.setInterval(() => {
      setResendCountdown((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          return 0;
        }

        return current - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [pendingVerificationEmail, resendCountdown]);

  const handleChange = (event) => {
    const { name, value } = event.target;

    if (name === "email" && existingAccount) {
      setExistingAccount(false);
      setError("");
    }

    setFormData((current) => ({
      ...current,
      [name]: value,
    }));
  };

  const focusVerificationInput = (index) => {
    const input = codeInputRefs.current[index];

    if (input) {
      input.focus();
      input.select();
    }
  };

  const resetVerificationCode = () => {
    setVerificationCode(
      Array.from({ length: VERIFICATION_CODE_LENGTH }, () => ""),
    );
    codeInputRefs.current[0]?.focus?.();
  };

  const handleVerificationChange = (index, value) => {
    const digits = String(value ?? "").replace(/\D/g, "");

    if (!digits) {
      setVerificationCode((current) => {
        const next = [...current];
        next[index] = "";
        return next;
      });
      return;
    }

    setVerificationCode((current) => {
      const next = [...current];
      let targetIndex = index;

      for (const digit of digits.slice(0, VERIFICATION_CODE_LENGTH - index)) {
        next[targetIndex] = digit;
        targetIndex += 1;
      }

      const nextIndex = Math.min(targetIndex, VERIFICATION_CODE_LENGTH - 1);
      queueMicrotask(() => focusVerificationInput(nextIndex));

      return next;
    });
  };

  const handleVerificationPaste = (event) => {
    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, VERIFICATION_CODE_LENGTH);

    if (!pasted) {
      return;
    }

    event.preventDefault();

    setVerificationCode(() => {
      const next = Array.from(
        { length: VERIFICATION_CODE_LENGTH },
        (_, index) => pasted[index] ?? "",
      );
      queueMicrotask(() =>
        focusVerificationInput(
          Math.min(pasted.length, VERIFICATION_CODE_LENGTH - 1),
        ),
      );
      return next;
    });
  };

  const handleVerificationKeyDown = (index, event) => {
    if (event.key === "Backspace" && !verificationCode[index] && index > 0) {
      event.preventDefault();
      focusVerificationInput(index - 1);
      setVerificationCode((current) => {
        const next = [...current];
        next[index - 1] = "";
        return next;
      });
    }

    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusVerificationInput(index - 1);
    }

    if (event.key === "ArrowRight" && index < VERIFICATION_CODE_LENGTH - 1) {
      event.preventDefault();
      focusVerificationInput(index + 1);
    }
  };

  const handleResendCode = async () => {
    if (!pendingVerificationEmail) {
      return;
    }

    setVerificationError("");
    setVerificationMessage("");
    setIsResending(true);

    try {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: pendingVerificationEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/register/signup`,
        },
      });

      if (resendError) {
        throw resendError;
      }

      setResendCountdown(VERIFICATION_RESEND_SECONDS);
      setVerificationMessage(
        "A new code was requested. Check your inbox and spam folder.",
      );
      resetVerificationCode();
    } catch (resendErr) {
      setVerificationError(
        signupErrorMessage(resendErr, "Unable to resend the verification code right now."),
      );
    } finally {
      setIsResending(false);
    }
  };

  const handleVerifyCode = async (event) => {
    event.preventDefault();

    if (!pendingVerificationEmail) {
      setVerificationError("Please complete signup first.");
      return;
    }

    if (!isVerificationComplete) {
      setVerificationError("Enter the verification code from your email.");
      return;
    }

    setIsVerifying(true);
    setVerificationError("");
    setVerificationMessage("");

    try {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: pendingVerificationEmail,
        token: verificationToken,
        type: "signup",
      });

      if (verifyError) {
        throw verifyError;
      }

      if (!data?.session?.user?.id) {
        throw new Error(
          "We could not verify your account yet. Please try again.",
        );
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select(
          "id, full_name, email, phone_number, photo_url, date_of_birth, gender, role, account_type, status, created_at, updated_at",
        )
        .eq("id", data.session.user.id)
        .maybeSingle();

      if (profileError) {
        throw profileError;
      }

      if (!profile) {
        throw new Error("Your profile could not be loaded after verification.");
      }

      saveSessionUser(profile);
      setPendingVerificationEmail("");
      window.sessionStorage.removeItem(PENDING_VERIFICATION_EMAIL_KEY);
      setVerificationCode(
        Array.from({ length: VERIFICATION_CODE_LENGTH }, () => ""),
      );
      setResendCountdown(0);
      completeSignupRedirect();
    } catch (verifyErr) {
      setVerificationError(
        verifyErr.message || "Unable to verify your account right now.",
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setExistingAccount(false);
    setNotice("");

    const cleanName = formData.name.trim();
    const cleanEmail = formData.email.trim();
    const cleanPassword = formData.password.trim();
    const cleanConfirmPassword = formData.confirmPassword.trim();

    if (!cleanName || !cleanEmail || !cleanPassword || !cleanConfirmPassword) {
      setError("Please complete all signup fields.");
      return;
    }

    if (cleanPassword !== cleanConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);

    try {
      await assertCustomerWritesEnabled();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password: cleanPassword,
        options: {
          emailRedirectTo: `${window.location.origin}/register/signup`,
          data: {
            full_name: cleanName,
          },
        },
      });

      if (isExistingSignupAccount(data, signUpError)) {
        window.sessionStorage.removeItem(PENDING_VERIFICATION_EMAIL_KEY);
        setPendingVerificationEmail("");
        setExistingAccount(true);
        setError(EXISTING_ACCOUNT_MESSAGE);
        return;
      }

      if (signUpError) {
        throw signUpError;
      }

      if (!data?.user && !data?.session) {
        throw new Error("Unable to start account verification. Please try again.");
      }

      if (!data?.session) {
        const verificationEmail = cleanEmail.toLowerCase();
        setPendingVerificationEmail(verificationEmail);
        window.sessionStorage.setItem(
          PENDING_VERIFICATION_EMAIL_KEY,
          verificationEmail,
        );
        setVerificationCode(
          Array.from({ length: VERIFICATION_CODE_LENGTH }, () => ""),
        );
        setResendCountdown(VERIFICATION_RESEND_SECONDS);
        setNotice(
          "Check your email for the verification code to activate your account.",
        );
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select(
          "id, full_name, email, phone_number, photo_url, date_of_birth, gender, role, account_type, status, created_at, updated_at",
        )
        .eq("id", data.session.user.id)
        .maybeSingle();

      if (profileError) {
        throw profileError;
      }

      if (!profile) {
        throw new Error("Your profile could not be loaded after signup.");
      }

      saveSessionUser(profile);
      window.sessionStorage.removeItem(PENDING_VERIFICATION_EMAIL_KEY);
      completeSignupRedirect();
    } catch (authError) {
      setError(signupErrorMessage(authError, "Unable to create your account right now."));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page auth-page--signup">
      <section className="auth-shell">
        <aside className="auth-panel auth-panel--visual">
          <div className="auth-visual__text">
            <p className="auth-visual__eyebrow">Nexus Import Hub</p>
            <h2 className="auth-visual__title">
              Create your Nexus account with confidence.
            </h2>
            <p className="auth-visual__lead">
              Keep your details saved, shop faster, and track every shipment
              from one account.
            </p>

            <ul className="auth-visual__points" aria-label="Benefits">
              <li>
                <span className="auth-visual__point-icon" aria-hidden="true">
                  <SparkIcon />
                </span>
                <span>Saved details</span>
              </li>
              <li>
                <span className="auth-visual__point-icon" aria-hidden="true">
                  <RouteIcon />
                </span>
                <span>Order tracking</span>
              </li>
              <li>
                <span className="auth-visual__point-icon" aria-hidden="true">
                  <ShieldIcon />
                </span>
                <span>Secure profile</span>
              </li>
            </ul>
          </div>
        </aside>

        <section className="auth-panel auth-panel--form">
          <div className="auth-card__header">
            <div className="auth-card__badge">
              <strong>Nexus Imports</strong>
            </div>
            <h2>Create Your Account</h2>
            <span>
              Join Nexus to shop faster, track orders, and manage checkout with
              ease.
            </span>
          </div>

          {notice ? <div className="auth-card__notice">{notice}</div> : null}

          <form className="auth-form" onSubmit={handleSubmit}>
            <label>
              Full name
              <input
                type="text"
                name="name"
                placeholder="Enter your name"
                value={formData.name}
                onChange={handleChange}
                autoComplete="name"
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                name="email"
                placeholder="Enter your email"
                value={formData.email}
                onChange={handleChange}
                autoComplete="email"
              />
            </label>
            <label className="auth-password">
              Password
              <div className="auth-password__field">
                <input
                  type={showPassword ? "text" : "password"}
                  name="password"
                  placeholder="Create a password"
                  value={formData.password}
                  onChange={handleChange}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="auth-password__toggle"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </label>
            <label className="auth-password">
              Confirm password
              <div className="auth-password__field">
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  name="confirmPassword"
                  placeholder="Confirm your password"
                  value={formData.confirmPassword}
                  onChange={handleChange}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="auth-password__toggle"
                  onClick={() => setShowConfirmPassword((current) => !current)}
                  aria-label={
                    showConfirmPassword
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                >
                  {showConfirmPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </label>

            {error || oauthCallbackError ? <p className="auth-form__error" role="alert">{error || oauthCallbackError}</p> : null}
            {existingAccount ? (
              <div className="auth-form__row auth-form__row--existing-account">
                <Link to="/register/login" state={location.state}>Log in</Link>
                <Link to="/register/forgot-password">Reset password</Link>
              </div>
            ) : null}

            <button
              type="submit"
              className="auth-form__button"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Creating account..." : "Create account"}
            </button>

            <div className="auth-social">
              <div className="auth-social__divider"><span>Or continue with</span></div>
              <div className="auth-social__buttons">
                <button
                  type="button"
                  className="auth-social__button auth-social__button--google"
                  onClick={handleGoogleSignup}
                  disabled={isSubmitting}
                >
                  <span className="auth-social__button-icon" aria-hidden="true"><GoogleIcon /></span>
                  <span>Continue with Google</span>
                </button>
              </div>
            </div>

            <p className="auth-legal">
              By creating an account, you agree to the <Link to="/terms-and-conditions">Terms and Conditions</Link> and acknowledge the <Link to="/privacy-policy">Privacy Policy</Link>.
            </p>
          </form>

          {pendingVerificationEmail ? (
            <div
              className="auth-verification"
              role="dialog"
              aria-modal="true"
              aria-labelledby="signup-verification-title"
            >
              <div className="auth-verification__backdrop" aria-hidden="true" />
              <div className="auth-verification__panel">
                <p className="auth-verification__eyebrow">Email verification</p>
                <h3 id="signup-verification-title">
                  Verify Your Email
                </h3>
                <p className="auth-verification__lead">
                  Enter the verification code for{" "}
                  <strong>{pendingVerificationEmail}</strong>. Check your spam folder if you don't see it.
                </p>

                <form
                  className="auth-verification__form"
                  onSubmit={handleVerifyCode}
                >
                  <div
                    className="auth-verification__code"
                    aria-label="Verification code"
                  >
                    {verificationCode.map((digit, index) => (
                      <input
                        key={`verification-digit-${index}`}
                        ref={(node) => {
                          codeInputRefs.current[index] = node;
                        }}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={1}
                        value={digit}
                        onChange={(event) =>
                          handleVerificationChange(index, event.target.value)
                        }
                        onPaste={
                          index === 0 ? handleVerificationPaste : undefined
                        }
                        onKeyDown={(event) =>
                          handleVerificationKeyDown(index, event)
                        }
                        aria-label={`Verification code digit ${index + 1}`}
                        disabled={isVerifying || isResending}
                      />
                    ))}
                  </div>

                  <div className="auth-verification__meta">
                    <span>
                      {resendCountdown > 0
                        ? "Didn't receive a code? You can request another shortly."
                        : "If the code expires, request a new one."}
                    </span>
                  </div>

                  {verificationError ? (
                    <p className="auth-form__error" role="alert">{verificationError}</p>
                  ) : null}
                  {verificationMessage ? (
                    <div className="auth-card__notice" role="status">
                      {verificationMessage}
                    </div>
                  ) : null}

                  <div className="auth-verification__actions">
                    <button
                      type="submit"
                      className="auth-form__button"
                      disabled={
                        isVerifying || isResending || !isVerificationComplete
                      }
                    >
                      {isVerifying ? "Verifying..." : "Verify code"}
                    </button>

                    <button
                      type="button"
                      className="auth-verification__resend"
                      onClick={handleResendCode}
                      disabled={
                        isVerifying || isResending || resendCountdown > 0
                      }
                    >
                      {isResending
                        ? "Resending..."
                        : resendCountdown > 0
                          ? `Resend in ${Math.floor(resendCountdown / 60)}:${String(
                              resendCountdown % 60,
                            ).padStart(2, "0")}`
                          : "Resend code"}
                    </button>
                    <Link
                      className="auth-verification__back-link"
                      to="/register/login"
                      state={location.state}
                      onClick={() => window.sessionStorage.removeItem(PENDING_VERIFICATION_EMAIL_KEY)}
                    >
                      Back to Login
                    </Link>
                  </div>
                </form>
              </div>
            </div>
          ) : null}

          <p className="auth-switch">
            Already have an account? <Link to="/register/login">Login</Link>
          </p>
        </section>
      </section>
    </main>
  );
}

export default Signup;
