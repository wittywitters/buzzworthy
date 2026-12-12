// Where the PeerJS broker is and which ICE servers to use. No PeerJS import, so
// it can be unit-tested.

export interface BrokerConfig {
  host: string;
  port: number;
  path: string;
  secure: boolean;
}

/** The settings read from the environment at build time. All optional. */
export interface BrokerEnv {
  readonly VITE_PEER_HOST?: string;
  readonly VITE_PEER_PORT?: string;
  readonly VITE_PEER_PATH?: string;
  /** "false" for plain http and ws. Anything else means https and wss. */
  readonly VITE_PEER_SECURE?: string;
}

/** The broker from VITE_PEER_*, or PeerJS's free public one. */
export function brokerFromEnv(env: BrokerEnv): BrokerConfig {
  const secure = env.VITE_PEER_SECURE?.trim().toLowerCase() !== "false";
  const port = env.VITE_PEER_PORT ? Number(env.VITE_PEER_PORT) : secure ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`VITE_PEER_PORT should be a port number, not "${env.VITE_PEER_PORT}"`);
  }
  return {
    host: env.VITE_PEER_HOST || "0.peerjs.com",
    port,
    path: env.VITE_PEER_PATH || "/",
    secure,
  };
}

/**
 * Set here and not left to PeerJS's defaults, so a library update can't change
 * them. The TURN relay is PeerJS's free one: best effort, with public credentials.
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  {
    urls: ["turn:eu-0.turn.peerjs.com:3478", "turn:us-0.turn.peerjs.com:3478"],
    username: "peerjs",
    credential: "peerjsp",
  },
];
