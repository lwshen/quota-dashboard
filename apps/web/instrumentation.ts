export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startPoller } = await import("@/server/usage/poller");
    startPoller();
    const { startLocalUsagePriceSync } = await import("@/server/usage/local-usage-price-sync");
    startLocalUsagePriceSync();
    const { sendStartupNotification } = await import("@/server/notify");
    void sendStartupNotification(new Date());
  }
}
