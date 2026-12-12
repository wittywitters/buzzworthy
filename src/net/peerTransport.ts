// The real Transport: PeerJS 1.5.5 over WebRTC. This is the only file that
// imports PeerJS.

import { type DataConnection, Peer, type PeerError } from "peerjs";
import { randomHex } from "../random";
import { loadIceServers } from "./iceServers";
import { brokerFromEnv } from "./peerConfig";
import type { Message } from "./protocol";
import {
  BaseConnection,
  CONNECT_TIMEOUT_MS,
  type Connection,
  Listeners,
  OPEN_TIMEOUT_MS,
  type OpenTransport,
  type Transport,
  TransportError,
  type TransportOptions,
  type Unsubscribe,
} from "./transport";

/** How long a closed connection may take to deliver its last messages. */
const FLUSH_MS = 1_000;

/** Register with the broker. Rejects with a TransportError, after which nothing is left running. */
export const openPeerTransport: OpenTransport = async (options = {}) =>
  // Asked for first: once the Peer registers, a phone can call, and that connection needs them.
  openPeer(options, await loadIceServers(import.meta.env.VITE_ICE_URL));

const openPeer = (options: TransportOptions, iceServers: RTCIceServer[]): Promise<Transport> =>
  new Promise((resolve, reject) => {
    const { id = `buzzworthy-peer-${randomHex()}`, token = randomHex(), openTimeoutMs = OPEN_TIMEOUT_MS } = options;
    const peer = new Peer(id, { ...brokerFromEnv(import.meta.env), token, config: { iceServers } });

    const stop = () => {
      clearTimeout(timer);
      peer.off("open", opened);
      peer.off("error", failed);
    };
    const giveUp = (error: TransportError) => {
      stop();
      peer.destroy();
      reject(error);
    };
    const opened = () => {
      stop();
      resolve(new PeerTransport(peer, id, options));
    };
    const failed = (error: PeerError<string>) => giveUp(fromPeerError(error));
    const timer = setTimeout(() => giveUp(new TransportError("broker-unreachable", "timed out")), openTimeoutMs);
    peer.on("open", opened);
    peer.on("error", failed);
  });

class PeerTransport implements Transport {
  brokerConnected = true;
  private closed = false;
  private readonly brokerChanges = new Set<(connected: boolean) => void>();
  private readonly incoming = new Listeners<Connection>();
  private readonly connections = new Set<Connection>();
  private reconnecting: Promise<void> | null = null;

  constructor(
    private readonly peer: Peer,
    readonly id: string,
    private readonly options: { openTimeoutMs?: number; connectTimeoutMs?: number },
  ) {
    peer.on("open", () => this.setBroker(true));
    peer.on("disconnected", () => this.setBroker(false));
    peer.on("connection", (raw) => {
      // The caller picks these. Ours always asks for ordered JSON, so anything else isn't one of our phones.
      if (raw.serialization !== "json" || !raw.reliable) raw.close();
      // Once: Chromium sometimes says "open" twice, and two Connections on one channel would close each other.
      else raw.once("open", () => this.incoming.send(this.wrap(raw)));
    });
  }

  onBrokerChange(listener: (connected: boolean) => void): Unsubscribe {
    const entry = (connected: boolean) => listener(connected);
    this.brokerChanges.add(entry);
    return () => void this.brokerChanges.delete(entry);
  }

  onConnection(listener: (connection: Connection) => void): Unsubscribe {
    return this.incoming.add(listener);
  }

  reconnect(): Promise<void> {
    if (this.closed) return Promise.reject(new TransportError("closed"));
    if (this.brokerConnected) return Promise.resolve();
    this.reconnecting ??= this.tryReconnect().finally(() => (this.reconnecting = null));
    return this.reconnecting;
  }

  private tryReconnect(): Promise<void> {
    const { peer } = this;
    return new Promise((resolve, reject) => {
      let reason = new TransportError("broker-unreachable", "timed out");
      const stop = () => {
        clearTimeout(timer);
        peer.off("open", opened);
        peer.off("error", failed);
        peer.off("disconnected", lost);
      };
      const opened = () => {
        stop();
        resolve();
      };
      // After a fatal error PeerJS always says "disconnected" too, so that ends the attempt.
      // Other errors can be about a connection that was being opened.
      const failed = (error: PeerError<string>) => (reason = fromPeerError(error));
      const lost = () => {
        stop();
        reject(this.closed ? new TransportError("closed") : reason);
      };
      // Hanging up matters: the broker never answers when it still holds our old session, but it
      // gives the ID up when this socket closes, so the next attempt works.
      const timer = setTimeout(() => peer.disconnect(), this.options.openTimeoutMs ?? OPEN_TIMEOUT_MS);
      peer.on("open", opened);
      peer.on("error", failed);
      peer.on("disconnected", lost);
      peer.reconnect();
    });
  }

  connect(remoteId: string): Promise<Connection> {
    if (this.closed) return Promise.reject(new TransportError("closed"));
    if (!this.brokerConnected) return Promise.reject(new TransportError("broker-unreachable", "not connected"));
    const { peer } = this;
    return new Promise((resolve, reject) => {
      // PeerJS defaults to unordered channels and a binary format.
      const raw = peer.connect(remoteId, { reliable: true, serialization: "json" });
      const stop = () => {
        clearTimeout(timer);
        peer.off("error", peerFailed);
        peer.off("close", peerClosed);
        raw.off("open", opened);
        raw.off("error", rawFailed);
      };
      const giveUp = (error: TransportError) => {
        stop();
        raw.close();
        reject(error);
      };
      const opened = () => {
        stop();
        resolve(this.wrap(raw));
      };
      const rawFailed = (error: PeerError<string>) => giveUp(new TransportError("peer-unreachable", error.message));
      // A missing peer is reported on the Peer, with the ID only in the text.
      const peerFailed = (error: PeerError<string>) => {
        if (error.type === "peer-unavailable" && error.message.endsWith(` ${remoteId}`)) {
          giveUp(new TransportError("peer-not-found", remoteId));
        }
      };
      const peerClosed = () => giveUp(new TransportError("closed"));
      const timer = setTimeout(
        () => giveUp(new TransportError("peer-unreachable", "timed out")),
        this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      );
      peer.on("error", peerFailed);
      peer.on("close", peerClosed);
      raw.on("open", opened);
      raw.on("error", rawFailed);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.brokerConnected = false;
    for (const connection of [...this.connections]) connection.close();
    this.peer.destroy();
  }

  private setBroker(connected: boolean): void {
    if (this.closed || this.brokerConnected === connected) return;
    this.brokerConnected = connected;
    for (const listener of [...this.brokerChanges]) listener(connected);
  }

  private wrap(raw: DataConnection): Connection {
    const connection = new PeerConnection(raw);
    this.connections.add(connection);
    connection.onClose(() => this.connections.delete(connection));
    return connection;
  }
}

class PeerConnection extends BaseConnection {
  constructor(private readonly raw: DataConnection) {
    super(raw.peer);
    raw.on("data", (data) => this.receive(data));
    raw.on("close", () => this.close());
    raw.on("error", (error) => console.error(`Connection to ${raw.peer}:`, error.message));
  }

  protected transmit(message: Message): void {
    void this.raw.send(message);
  }

  protected hangUp(): void {
    const { raw } = this;
    if (!raw.open) return;
    // Closing outright would lose a message sent just before, like "kicked". This
    // asks the other side to close once it has read everything.
    raw.close({ flush: true });
    setTimeout(() => raw.close(), FLUSH_MS);
  }
}

function fromPeerError(error: PeerError<string>): TransportError {
  switch (error.type) {
    case "unavailable-id":
      return new TransportError("id-taken", error.message);
    case "browser-incompatible":
      return new TransportError("unsupported", error.message);
    default:
      return new TransportError("broker-unreachable", error.message);
  }
}
