import { supabase } from "../lib/supabaseClient";
import { createSessionReadCache } from "./readCache";

export const createAuthScopedReadCache = (options) => createSessionReadCache(supabase.auth, options);
