// Which STUN and TURN servers to use. STUN lets a phone and the host find a
// direct way to each other. When there is none, a TURN relay passes everything
// on. Its passwords expire, so they come from our Cloudflare Worker
// (worker/relay.js) each time. No PeerJS import, so it can be unit-tested.

/** Set here and not left to PeerJS's defaults, so a library update can't change them. */
export const STUN_ONLY: readonly RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

/** How long the Worker gets to answer. */
export const ICE_TIMEOUT_MS = 3_000;

/**
 * STUN plus the relay from the Worker at `url` (VITE_ICE_URL). Never rejects:
 * with no address, or no good answer in time, it's STUN only, which is enough
 * for most networks.
 */
export async function loadIceServers(url: string | undefined): Promise<RTCIceServer[]> {
  const address = url?.trim();
  if (!address) return [...STUN_ONLY];
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const relay = await Promise.race([
      fetchIceServers(address, controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("no answer in time")), ICE_TIMEOUT_MS);
      }),
    ]);
    // docs/RELAY.md tells people to look for these two lines.
    console.info("Relay ready");
    return [...STUN_ONLY, ...relay];
  } catch (error) {
    console.warn("No relay, so only direct connections will work:", error instanceof Error ? error.message : error);
    return [...STUN_ONLY];
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function fetchIceServers(url: string, signal: AbortSignal): Promise<RTCIceServer[]> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`the relay helper replied ${response.status}`);
  const servers = parseIceServers(await response.json());
  if (!servers) throw new Error("the relay helper's reply makes no sense");
  return servers;
}

/**
 * The servers in a Worker's reply, or null if anything about them is wrong.
 * Strict, because RTCPeerConnection throws on a bad entry, and then not even a
 * direct connection would work.
 */
export function parseIceServers(reply: unknown): RTCIceServer[] | null {
  if (!isObject(reply) || !Array.isArray(reply.iceServers) || reply.iceServers.length === 0) return null;
  const servers: RTCIceServer[] = [];
  for (const entry of reply.iceServers as unknown[]) {
    if (!isObject(entry)) return null;
    const { username, credential } = entry;
    const urls: unknown[] = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    if (urls.length === 0 || !urls.every(isIceUrl)) return null;
    if (urls.every((url) => url.startsWith("stun"))) servers.push({ urls });
    else if (isText(username) && isText(credential)) servers.push({ urls, username, credential });
    else return null;
  }
  return servers;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Like stun:example.com:3478 or turns:example.com:443?transport=tcp. */
function isIceUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(?:stuns?:[a-z\d.-]+(?::(\d+))?|turns?:[a-z\d.-]+(?::(\d+))?(?:\?transport=(?:udp|tcp))?)$/i.exec(value);
  if (!match) return false;
  const port = Number(match[1] ?? match[2] ?? 3478);
  return port >= 1 && port <= 65535;
}
