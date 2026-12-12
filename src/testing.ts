// Helpers for unit tests. The site never imports this.

import { spyOn } from "bun:test";
import type { App } from "./app";
import { MemoryNetwork } from "./net/memoryTransport";
import { createStore, type Store } from "./storage";

/** Let everything already sent arrive. Works with fake timers too. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

/** A store of its own, so a test can have several phones. */
export function memoryStore(): Store {
  return createStore(() => {
    throw new Error("no storage");
  });
}

export function testApp(network = new MemoryNetwork()): App {
  return { open: network.open, store: memoryStore(), siteUrl: "https://example.com/buzzworthy/" };
}

/** Expected failures are logged for whoever is debugging. Keeps them out of the test output. */
export function hushErrors(): () => void {
  const spy = spyOn(console, "error").mockImplementation(() => {});
  return () => spy.mockRestore();
}
