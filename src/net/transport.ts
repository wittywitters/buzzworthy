// How the host and phones reach each other. Game code uses only these types, so
// it never imports PeerJS. There are two implementations:
//   openPeerTransport  (peerTransport.ts)    real WebRTC, through a PeerJS broker
//   MemoryNetwork.open (memoryTransport.ts)  a fake for unit tests
//
// Code that needs a network should take an OpenTransport, so tests can pass the fake.

import type { Message } from "./protocol";

export type OpenTransport = (options?: TransportOptions) => Promise<Transport>;

export interface TransportOptions {
  /** The ID to register with the broker. The host uses hostPeerId(code). Left out: a random one. */
  id?: string;
  /** Proves that an ID is ours, so a reloaded host can take its old one back. Left out: a random one. */
  token?: string;
  /** How long to wait for the broker, not counting up to 3 s to get the relay's password first. 10 s if left out. */
  openTimeoutMs?: number;
  /** How long `connect` waits for the other side. 12 s if left out. */
  connectTimeoutMs?: number;
}

export const OPEN_TIMEOUT_MS = 10_000;
export const CONNECT_TIMEOUT_MS = 12_000;

/** Our registration with the broker, and where connections come from. Rejections are always a TransportError. */
export interface Transport {
  readonly id: string;
  /**
   * Whether the broker can currently introduce new peers. Losing it doesn't
   * affect connections that are already open.
   */
  readonly brokerConnected: boolean;
  /** Called when brokerConnected changes. Not called because of `close`. */
  onBrokerChange(listener: (connected: boolean) => void): Unsubscribe;
  /**
   * Register with the broker again after losing it. One attempt: the caller
   * waits and retries. Resolves at once if still connected.
   */
  reconnect(): Promise<void>;
  /** Open a connection to another peer. One attempt. */
  connect(remoteId: string): Promise<Connection>;
  /** Called with each connection another peer opens to us, once it's ready to use. */
  onConnection(listener: (connection: Connection) => void): Unsubscribe;
  /** Close every connection and leave the broker for good. */
  close(): void;
}

/** An open, ordered channel to one peer. Once closed it stays closed: open a new one to rejoin. */
export interface Connection {
  readonly remoteId: string;
  /** False once closed. A dead link (a locked phone) can stay "open" for a while, hence the pings. */
  readonly open: boolean;
  /** Does nothing if the connection is closed. Messages must stay under 16 kB. */
  send(message: Message): void;
  /** What arrives is unchecked: run it through parsePhoneMessage or parseHostMessage. */
  onMessage(listener: (data: unknown) => void): Unsubscribe;
  /** Called once, whichever side closed it. Called soon after adding if it's already closed. */
  onClose(listener: () => void): Unsubscribe;
  close(): void;
}

export type Unsubscribe = () => void;

export type TransportErrorCode =
  /** No answer from the broker, or it isn't connected right now. */
  | "broker-unreachable"
  /** Someone else (or our own old session, for up to 90 s) holds the ID. */
  | "id-taken"
  /** The broker knows no peer with that ID. */
  | "peer-not-found"
  /** The peer exists but no connection could be made to it. */
  | "peer-unreachable"
  /** This browser has no WebRTC. */
  | "unsupported"
  /** `close` was called on this transport. */
  | "closed";

/** Show people your own words for each code: `message` is for the console. */
export class TransportError extends Error {
  override readonly name = "TransportError";
  constructor(
    readonly code: TransportErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

// --- Shared by both implementations ---------------------------------------

/** A list of listeners. Events sent before the first listener is added are kept for it, in order. */
export class Listeners<T> {
  private readonly all = new Set<(event: T) => void>();
  private early: T[] | null = [];

  add(listener: (event: T) => void): Unsubscribe {
    // Wrapped, so adding the same function twice makes two listeners.
    const entry = (event: T) => listener(event);
    this.all.add(entry);
    const early = this.early;
    this.early = null;
    early?.forEach(entry);
    return () => void this.all.delete(entry);
  }

  send(event: T): void {
    if (this.early) this.early.push(event);
    else for (const listener of [...this.all]) listener(event);
  }
}

/** The parts of a Connection that don't depend on what carries the messages. */
export abstract class BaseConnection implements Connection {
  private readonly messages = new Listeners<unknown>();
  private readonly closeListeners = new Set<() => void>();
  private isOpen = true;

  constructor(readonly remoteId: string) {}

  get open(): boolean {
    return this.isOpen;
  }

  send(message: Message): void {
    if (this.isOpen) this.transmit(message);
  }

  onMessage(listener: (data: unknown) => void): Unsubscribe {
    return this.messages.add(listener);
  }

  onClose(listener: () => void): Unsubscribe {
    const entry = () => listener();
    this.closeListeners.add(entry);
    if (!this.isOpen) queueMicrotask(() => this.closeListeners.delete(entry) && entry());
    return () => void this.closeListeners.delete(entry);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.hangUp();
    const listeners = [...this.closeListeners];
    this.closeListeners.clear();
    for (const listener of listeners) listener();
  }

  /** Put a message on the wire. Only called while open. */
  protected abstract transmit(message: Message): void;
  /** Tell the other side we're gone. Called once. */
  protected abstract hangUp(): void;

  /** Implementations call this with each message that arrives. */
  protected receive(data: unknown): void {
    if (this.isOpen) this.messages.send(data);
  }
}
