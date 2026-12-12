/** A port nobody is using, so several checkouts can run their tests at once. */
export function freePort(): string {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return String(port);
}
