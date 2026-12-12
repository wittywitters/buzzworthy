import { describe, expect, test } from "bun:test";
import { brokerFromEnv, ICE_SERVERS } from "./peerConfig";

describe("brokerFromEnv", () => {
  test("uses the public broker when nothing is set", () => {
    const expected = { host: "0.peerjs.com", port: 443, path: "/", secure: true };
    expect(brokerFromEnv({})).toEqual(expected);
    expect(brokerFromEnv({ VITE_PEER_HOST: "", VITE_PEER_PORT: "", VITE_PEER_PATH: "", VITE_PEER_SECURE: "" })).toEqual(expected);
  });

  test("reads every setting", () => {
    const env = { VITE_PEER_HOST: "127.0.0.1", VITE_PEER_PORT: "9000", VITE_PEER_PATH: "/broker", VITE_PEER_SECURE: "false" };
    expect(brokerFromEnv(env)).toEqual({ host: "127.0.0.1", port: 9000, path: "/broker", secure: false });
  });

  test("the port follows VITE_PEER_SECURE when it isn't set", () => {
    expect(brokerFromEnv({ VITE_PEER_SECURE: "false" }).port).toBe(80);
    expect(brokerFromEnv({ VITE_PEER_SECURE: "true" }).port).toBe(443);
  });

  test.each(["abc", "0", "70000", "90.5"])("refuses port %p", (VITE_PEER_PORT) => {
    expect(() => brokerFromEnv({ VITE_PEER_PORT })).toThrow("VITE_PEER_PORT");
  });
});

test("ICE servers are Google STUN plus the PeerJS TURN relay", () => {
  expect(ICE_SERVERS.flatMap((server) => server.urls)).toEqual([
    "stun:stun.l.google.com:19302",
    "turn:eu-0.turn.peerjs.com:3478",
    "turn:us-0.turn.peerjs.com:3478",
  ]);
});
