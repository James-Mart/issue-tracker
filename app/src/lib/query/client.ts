import { QueryClient, timeoutManager } from "@tanstack/react-query";
import { runAsBackground } from "@/lib/trace/interactions";

/**
 * Run every `refetchInterval` tick as background work, from here on. The
 * library takes an interval only for that poll, and a `queryFn` cannot tell
 * it from a fetch an input caused. Call before the first query starts.
 */
export function runIntervalPollsAsBackground(): void {
  // The library calls these as methods of the provider, which a browser's
  // own timer functions refuse.
  timeoutManager.setTimeoutProvider({
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (tick, delay) => setInterval(() => runAsBackground(tick), delay),
    clearInterval: (id) => clearInterval(id),
  });
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 2_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}
