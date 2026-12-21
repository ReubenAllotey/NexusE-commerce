// Browser and server confirmation must both succeed before showing Enabled.
export function getPushSupport() {
  const hasBrowser = typeof window !== "undefined" && typeof navigator !== "undefined";
  const isIos = hasBrowser && (/iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  const standalone = hasBrowser && (navigator.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)")?.matches === true);
  const needsInstall = Boolean(isIos && !standalone);
  return {
    isIos: Boolean(isIos),
    needsInstall,
    supported: Boolean(hasBrowser && !needsInstall && window.isSecureContext !== false &&
      "Notification" in window && "serviceWorker" in navigator && "PushManager" in window),
  };
}

function decodePublicKey(value) {
  try {
    const key = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    if (key.length !== 65 || key[0] !== 4) throw new Error();
    return key;
  } catch {
    throw new Error("The notification server key is invalid. Please contact support.");
  }
}

function keysMatch(subscription, key) {
  const saved = subscription.options?.applicationServerKey;
  if (!saved) return true; // Older browsers may not expose this property.
  const bytes = new Uint8Array(saved);
  return bytes.length === key.length && bytes.every((value, index) => value === key[index]);
}

export function createPushClient({ getAccessToken, timeoutMs = 12000 }) {
  async function bounded(promise, message) {
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function getRegistration() {
    try {
      // Retry registration here rather than relying on a silent startup failure.
      return await bounded((async () => {
        await navigator.serviceWorker.register("/sw.js");
        const registration = await navigator.serviceWorker.ready;
        if (!registration?.pushManager) throw new Error();
        return registration;
      })(), "Notification setup timed out.");
    } catch {
      throw new Error("Notification setup could not start. Refresh the page and try again.");
    }
  }

  async function getSubscription(registration) {
    return bounded(registration.pushManager.getSubscription(), "Could not check this device. Please try again.");
  }

  async function request(path, { method = "GET", token, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(path, {
        method,
        cache: "no-store",
        signal: controller.signal,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok !== true) {
        throw new Error(payload?.message || "The notification server is unavailable. Please try again.");
      }
      return payload;
    } catch (error) {
      if (error.name === "AbortError" || error instanceof TypeError) {
        throw new Error("Couldn't reach the notification server. Check your connection and try again.", { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function accessToken() {
    return bounded(getAccessToken(), "Could not restore your session. Please sign in again.");
  }

  async function getPushDeviceStatus() {
    if (!getPushSupport().supported) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    if (Notification.permission !== "granted") return "disabled";
    const registration = await getRegistration();
    const subscription = await getSubscription(registration);
    if (!subscription) return "disabled";
    const token = await accessToken();
    const result = await request("/api/push/status", { method: "POST", token, body: { endpoint: subscription.endpoint } });
    return result.active === true ? "enabled" : "reconnect";
  }

  async function enablePushNotifications() {
    const support = getPushSupport();
    if (!support.supported) return { ok: false, reason: "unsupported", message: "Push notifications are not supported in this browser." };
    if (Notification.permission === "denied") return { ok: false, reason: "blocked", message: "Notifications are blocked in your browser or device settings. Allow them and reopen this page." };

    // Permission prompt must be triggered directly by the user's click.
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, reason: permission === "denied" ? "blocked" : "disabled", message: permission === "denied" ? "Notifications are blocked. Allow them in your browser or device settings and reopen this page." : "Permission was not granted. Tap Enable Notifications to try again." };
    }

    const [token, keyPayload, registration] = await Promise.all([
      accessToken(), request("/api/push/public-key"), getRegistration(),
    ]);
    const applicationServerKey = decodePublicKey(keyPayload.publicKey);
    let subscription = await getSubscription(registration);
    if (subscription && !keysMatch(subscription, applicationServerKey)) {
      // A configuration change requires a replacement browser subscription.
      const removed = await bounded(subscription.unsubscribe(), "Could not refresh this device subscription. Try again.");
      if (!removed) throw new Error("Could not refresh this device subscription. Try again.");
      subscription = null;
    }
    if (!subscription) {
      try {
        subscription = await bounded(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }), "Notification registration timed out.");
      } catch {
        throw new Error("Your browser could not register for notifications. Check your connection and notification permissions, then try again.");
      }
    }
    const json = subscription.toJSON();
    await request("/api/push/subscribe", {
      method: "POST", token,
      body: { endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent, platform: navigator.platform },
    });
    return { ok: true, subscription };
  }

  async function disablePushNotifications() {
    if (!getPushSupport().supported) return { ok: true };
    const registration = await getRegistration();
    const subscription = await getSubscription(registration);
    if (!subscription) return { ok: true };
    const token = await accessToken();
    await request("/api/push/unsubscribe", { method: "DELETE", token, body: { endpoint: subscription.endpoint } });
    const removed = await bounded(subscription.unsubscribe(), "Could not remove this device subscription. Try again.");
    if (!removed && await getSubscription(registration)) throw new Error("Could not remove this device subscription. Please try again.");
    return { ok: true };
  }

  return { getPushDeviceStatus, enablePushNotifications, disablePushNotifications };
}
