let modeRequest = null;

export async function assertCustomerWritesEnabled() {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return;
  }

  if (!modeRequest) {
    modeRequest = fetch("/api/runtime/database-reset-mode", {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.databaseResetMode === true) {
        throw new Error("Customer changes are temporarily unavailable while maintenance is in progress.");
      }
      return payload;
    }).finally(() => {
      modeRequest = null;
    });
  }

  await modeRequest;
}
