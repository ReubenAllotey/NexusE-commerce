import { supabase } from "../lib/supabaseClient";
import { createPushClient } from "./pushSubscriptionCore";

export { getPushSupport } from "./pushSubscriptionCore";

async function getAccessToken() {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) {
    throw new Error(error?.message || "Please sign in again to manage notifications.");
  }
  return data.session.access_token;
}

export const { getPushDeviceStatus, enablePushNotifications, disablePushNotifications } = createPushClient({ getAccessToken });
