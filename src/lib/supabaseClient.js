import { createClient } from "@supabase/supabase-js";
import { createRequestDiagnostics } from "../shared/requestDiagnostics";

const requestDiagnostics = createRequestDiagnostics();
export const getSupabaseRequestDiagnostics = requestDiagnostics.snapshot;

function normalizeSupabaseBaseUrl(value) {
  const raw = String(value ?? "").trim();

  if (!raw) {
    return "";
  }

  try {
    const parsed = new URL(raw);
    parsed.pathname = "/";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return raw
      .replace(/\/(rest|auth|storage|functions)\/v1\/?.*$/i, "")
      .replace(/\/+$/, "");
  }
}

const supabaseUrl = normalizeSupabaseBaseUrl(import.meta.env.VITE_SUPABASE_URL);
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const hasSupabaseConfig = Boolean(supabaseUrl && supabaseAnonKey);
const REMEMBER_SESSION_KEY = "nexus.rememberSession";

function getBrowserStorage(name) {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window[name];
  } catch {
    return null;
  }
}

function shouldRememberSession() {
  return getBrowserStorage("localStorage")?.getItem(REMEMBER_SESSION_KEY) !== "false";
}

const authStorage = {
  getItem(key) {
    const local = getBrowserStorage("localStorage");
    const session = getBrowserStorage("sessionStorage");
    return shouldRememberSession()
      ? local?.getItem(key) ?? session?.getItem(key) ?? null
      : session?.getItem(key) ?? null;
  },
  setItem(key, value) {
    const local = getBrowserStorage("localStorage");
    const session = getBrowserStorage("sessionStorage");
    const target = shouldRememberSession() ? local : session;
    const other = shouldRememberSession() ? session : local;
    target?.setItem(key, value);
    other?.removeItem(key);
  },
  removeItem(key) {
    getBrowserStorage("localStorage")?.removeItem(key);
    getBrowserStorage("sessionStorage")?.removeItem(key);
  },
};

export function loadRememberSession() {
  return shouldRememberSession();
}

export function setRememberSession(remember) {
  const local = getBrowserStorage("localStorage");
  const session = getBrowserStorage("sessionStorage");
  local?.setItem(REMEMBER_SESSION_KEY, remember ? "true" : "false");

  if (!remember && local && session) {
    for (let index = 0; index < local.length; index += 1) {
      const key = local.key(index);
      if (key?.startsWith("sb-") && key.endsWith("-auth-token")) {
        const value = local.getItem(key);
        if (value) session.setItem(key, value);
        local.removeItem(key);
        index -= 1;
      }
    }
  }
}

function createMissingSupabaseQuery(error) {
  const terminalResult = () => Promise.resolve({ data: null, error });

  const query = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "select") {
          return () => query;
        }

        if (
          prop === "eq" ||
          prop === "neq" ||
          prop === "gt" ||
          prop === "gte" ||
          prop === "lt" ||
          prop === "lte" ||
          prop === "like" ||
          prop === "ilike" ||
          prop === "in" ||
          prop === "is" ||
          prop === "contains" ||
          prop === "containedBy" ||
          prop === "overlaps" ||
          prop === "or" ||
          prop === "order" ||
          prop === "limit" ||
          prop === "range" ||
          prop === "rangeLt" ||
          prop === "rangeGt" ||
          prop === "rangeGte" ||
          prop === "rangeLte" ||
          prop === "order" ||
          prop === "not" ||
          prop === "match" ||
          prop === "csv" ||
          prop === "textSearch" ||
          prop === "filter" ||
          prop === "single" ||
          prop === "maybeSingle"
        ) {
          if (prop === "single" || prop === "maybeSingle") {
            return terminalResult;
          }

          return () => query;
        }

        if (prop === "insert" || prop === "update" || prop === "upsert" || prop === "delete" || prop === "rpc") {
          return () => ({
            select() {
              return query;
            },
            single: terminalResult,
            maybeSingle: terminalResult,
          });
        }

        if (prop === "then") {
          return undefined;
        }

        return () => query;
      },
    },
  );

  return query;
}

function createMissingSupabaseClient() {
  const error = new Error(
    "Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Supabase auth is disabled until they are set.",
  );

  console.error(error.message);

  return {
    auth: {
      getSession: async () => ({ data: { session: null }, error }),
      getUser: async () => ({ data: { user: null }, error }),
      onAuthStateChange: () => ({
        data: {
          subscription: {
            unsubscribe() {},
          },
        },
      }),
      signInWithPassword: async () => ({ data: null, error }),
      signInWithOAuth: async () => ({ data: { provider: null, url: null }, error }),
      signOut: async () => ({ error }),
      signUp: async () => ({ data: null, error }),
      updateUser: async () => ({ data: { user: null }, error }),
    },
    from: () => createMissingSupabaseQuery(error),
  };
}

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabaseAnonKey, {
      global: { fetch: requestDiagnostics.fetch },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Password recovery owns its URL exchange; do not consume it twice.
        detectSessionInUrl: typeof window === "undefined" || window.location.pathname !== "/account/set-password",
        storage: authStorage,
      },
    })
  : createMissingSupabaseClient();

// Recovery must not share a persisted session with the storefront or another
// browser tab. Keep its credentials in this client's memory until the user
// explicitly signs in using the newly saved password.
export function createPasswordRecoveryClient() {
  if (!hasSupabaseConfig) return createMissingSupabaseClient();
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { fetch: requestDiagnostics.fetch },
    auth: {
      storageKey: "nexus-password-recovery",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
