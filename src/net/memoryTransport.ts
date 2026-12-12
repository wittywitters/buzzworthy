// A fake network for unit tests, where host and phones run in one process. It
// follows the real one's rules: IDs and tokens, the same errors, JSON copies,
// and nothing arrives until the current code has finished.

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
  type Unsubscribe,
} from "./transport";

/** One pretend broker and the peers on it. Make a new one for each test. */
export class MemoryNetwork {
  /** @internal */ readonly peers = new Map<string, MemoryTransport>();
  private readonly all = new Set<MemoryTransport>();
  private readonly silent = new Set<string>();
  private brokerUp = true;
  private nextId = 1;

  /** Pass this wherever an OpenTransport is wanted. */
  readonly open: OpenTransport = async (options = {}) => {
    await Promise.resolve();
    const number = this.nextId++;
    const transport = new MemoryTransport(
      this,
      options.id ?? `memory-peer-${number}`,
      options.token ?? `memory-token-${number}`,
      options.openTimeoutMs ?? OPEN_TIMEOUT_MS,
      options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
    );
    await this.register(transport);
    this.all.add(transport);
    return transport;
  };

  /** Take the broker down or bring it back. Open connections carry on; peers must call `reconnect`. */
  setBroker(up: boolean): void {
    this.brokerUp = up;
    if (up) return;
    this.peers.clear();
    for (const transport of this.all) transport.setBroker(false);
  }

  /**
   * Cut a peer off without closing anything, as a locked phone does: its
   * connections still say "open", but what it and others send goes nowhere.
   */
  setSilent(id: string, silent: boolean): void {
    if (silent) this.silent.add(id);
    else this.silent.delete(id);
  }

  /** @internal */
  isSilent(id: string): boolean {
    return this.silent.has(id);
  }

  /** @internal */
  async register(transport: MemoryTransport): Promise<void> {
    if (!this.brokerUp) throw new TransportError("broker-unreachable");
    const holder = this.peers.get(transport.id);
    if (holder && holder.token !== transport.token) throw new TransportError("id-taken", transport.id);
    if (holder) {
      // Our own old session. PeerServer takes the token but never answers, so the
      // first try times out. That frees the ID, and the next try works.
      await new Promise((resolve) => setTimeout(resolve, transport.openTimeoutMs));
      if (this.peers.get(transport.id) === holder) this.peers.delete(transport.id);
      throw new TransportError("broker-unreachable", "timed out");
    }
    this.peers.set(transport.id, transport);
  }

  /** @internal */
  remove(transport: MemoryTransport): void {
    this.all.delete(transport);
    if (this.peers.get(transport.id) === transport) this.peers.delete(transport.id);
  }
}

class MemoryTransport implements Transport {
  brokerConnected = true;
  private closed = false;
  private readonly brokerChanges = new Set<(connected: boolean) => void>();
  private readonly incoming = new Listeners<Connection>();
  private readonly connections = new Set<MemoryConnection>();

  constructor(
    private readonly network: MemoryNetwork,
    readonly id: string,
    readonly token: string,
    readonly openTimeoutMs: number,
    private readonly connectTimeoutMs: number,
  ) {}

  onBrokerChange(listener: (connected: boolean) => void): Unsubscribe {
    const entry = (connected: boolean) => listener(connected);
    this.brokerChanges.add(entry);
    return () => void this.brokerChanges.delete(entry);
  }

  onConnection(listener: (connection: Connection) => void): Unsubscribe {
    return this.incoming.add(listener);
  }

  async reconnect(): Promise<void> {
    if (this.closed) throw new TransportError("closed");
    if (this.brokerConnected) return;
    await Promise.resolve();
    await this.network.register(this);
    this.setBroker(true);
  }

  async connect(remoteId: string): Promise<Connection> {
    if (this.closed) throw new TransportError("closed");
    if (!this.brokerConnected) throw new TransportError("broker-unreachable", "not connected");
    await Promise.resolve();
    const remote = this.network.peers.get(remoteId);
    if (!remote) throw new TransportError("peer-not-found", remoteId);
    if (this.network.isSilent(remoteId) || this.network.isSilent(this.id)) {
      await new Promise((resolve) => setTimeout(resolve, this.connectTimeoutMs));
      throw new TransportError("peer-unreachable", "timed out");
    }
    const ours = new MemoryConnection(this.network, this.id, remoteId);
    const theirs = new MemoryConnection(this.network, remoteId, this.id);
    ours.other = theirs;
    theirs.other = ours;
    this.keep(ours);
    remote.keep(theirs);
    remote.incoming.send(theirs);
    return ours;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.brokerConnected = false;
    this.network.remove(this);
    for (const connection of [...this.connections]) connection.close();
  }

  setBroker(connected: boolean): void {
    if (this.closed || this.brokerConnected === connected) return;
    this.brokerConnected = connected;
    for (const listener of [...this.brokerChanges]) listener(connected);
  }

  private keep(connection: MemoryConnection): void {
    this.connections.add(connection);
    connection.onClose(() => this.connections.delete(connection));
  }
}

class MemoryConnection extends BaseConnection {
  /** The far end of this connection. Set right after both are made. */
  other!: MemoryConnection;

  constructor(
    private readonly network: MemoryNetwork,
    private readonly localId: string,
    remoteId: string,
  ) {
    super(remoteId);
  }

  protected transmit(message: Message): void {
    const text = JSON.stringify(message);
    this.deliver(() => this.other.receive(JSON.parse(text)));
  }

  protected hangUp(): void {
    this.deliver(() => this.other.close());
  }

  private deliver(arrive: () => void): void {
    if (this.network.isSilent(this.localId) || this.network.isSilent(this.remoteId)) return;
    queueMicrotask(arrive);
  }
}
