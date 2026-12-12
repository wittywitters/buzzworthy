// The phone's side of a room: finds the host, says hello, and stays connected
// until something ends it. No DOM code.

import { type HostMessage, parseHostMessage, PROTOCOL_VERSION, type State } from "../net/protocol";
import { hostPeerId } from "../net/roomCode";
import { CONNECT_TIMEOUT_MS, type Connection, type OpenTransport, type Transport } from "../net/transport";
import { type Problem, problemFrom } from "../problems";
import type { SavedPlayer } from "./player";

export type SessionStatus =
  | { is: "joining" }
  /** `name` is the one the host uses, like "Sam 2". `state` is the newest from the host, which follows right after joining. */
  | { is: "joined"; name: string; seat: number; score: number; state: State | null }
  /** Over for good. Make a new session to try again. */
  | { is: "ended"; why: Problem };

export interface SessionOptions {
  open: OpenTransport;
  /** The room code. */
  code: string;
  player: SavedPlayer;
  /** Called with each new status. The first one is always "joining", and isn't announced. */
  onStatus: (status: SessionStatus) => void;
}

export class PhoneSession {
  private status: SessionStatus = { is: "joining" };
  private transport: Transport | null = null;
  private connection: Connection | null = null;
  private welcomeTimer: ReturnType<typeof setTimeout> | undefined;
  private left = false;

  constructor(private readonly options: SessionOptions) {
    this.join().catch((error: unknown) => {
      if (!this.over) this.end(problemFrom(error));
    });
  }

  /** Leave without telling `onStatus`. */
  leave(): void {
    this.left = true;
    this.hangUp();
  }

  /**
   * Buzz in. The host decides whether it's first, or too early, so this also
   * sends while the buzzers are closed. Does nothing when it can't count.
   */
  buzz(): void {
    const state = this.status.is === "joined" ? this.status.state : null;
    if (state?.clueId && canBuzz(state)) this.connection?.send({ v: PROTOCOL_VERSION, type: "buzz", clueId: state.clueId });
  }

  private get over(): boolean {
    return this.left || this.status.is === "ended";
  }

  private async join(): Promise<void> {
    const { open, code, player } = this.options;
    const transport = await open();
    if (this.over) return transport.close();
    this.transport = transport;
    const connection = await transport.connect(hostPeerId(code));
    // Left while connecting: hangUp has already closed it.
    if (this.over) return;
    this.connection = connection;
    connection.onMessage((data) => {
      const message = parseHostMessage(data);
      if (message && !this.over) this.receive(message);
    });
    connection.onClose(() => this.end(this.status.is === "joined" ? "lost" : "peer-unreachable"));
    this.sayHello(connection, player);
  }

  private sayHello(connection: Connection, { id, name }: SavedPlayer): void {
    connection.send({ v: PROTOCOL_VERSION, type: "hello", playerId: id, name });
    // The channel can open and the host still never answer.
    this.welcomeTimer = setTimeout(() => this.end("peer-unreachable"), CONNECT_TIMEOUT_MS);
  }

  private receive(message: HostMessage): void {
    switch (message.type) {
      case "welcome": {
        clearTimeout(this.welcomeTimer);
        const { name, seat, score } = message;
        // Forgets the last state: a host that was restarted counts `seq` from the start again.
        return this.setStatus({ is: "joined", name, seat, score, state: null });
      }
      case "state": {
        if (this.status.is !== "joined") return;
        const { state } = this.status;
        if (state && message.seq < state.seq) return;
        return this.setStatus({ ...this.status, score: message.yourScore, state: message });
      }
      case "buzzResult": {
        if (this.status.is !== "joined" || !this.status.state) return;
        // A full state follows. This gets every phone there a little sooner.
        const state: State = { ...this.status.state, phase: "answering", buzzersOpen: false, answeringId: message.winnerId };
        return this.setStatus({ ...this.status, state });
      }
      case "full":
      case "kicked":
        return this.end(message.type);
    }
  }

  private end(why: Problem): void {
    if (this.over) return;
    // First, so the close that follows isn't taken for another ending.
    this.status = { is: "ended", why };
    this.hangUp();
    this.options.onStatus(this.status);
  }

  private setStatus(status: SessionStatus): void {
    this.status = status;
    this.options.onStatus(status);
  }

  private hangUp(): void {
    clearTimeout(this.welcomeTimer);
    this.transport?.close();
    this.transport = null;
    this.connection = null;
  }
}

/** Whether a press is worth sending. Also true before the buzzers open: the host has to hear about early ones. */
function canBuzz({ phase, lockedOutUntil, alreadyTried }: State): boolean {
  return (phase === "clue" || phase === "open") && lockedOutUntil === undefined && !alreadyTried;
}
