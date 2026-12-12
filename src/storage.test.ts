import { beforeEach, describe, expect, test } from "bun:test";
import { createStore } from "./storage";

beforeEach(() => localStorage.clear());

describe("with working storage", () => {
  test("saves, reads and removes, under our own prefix", () => {
    const store = createStore();
    expect(store.get("name")).toBeNull();
    expect(store.set("name", "Sam")).toBe(true);
    expect(store.get("name")).toBe("Sam");
    expect(localStorage.getItem("buzzworthy:name")).toBe("Sam");
    store.remove("name");
    expect(store.get("name")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  test("a later page sees what an earlier one saved", () => {
    createStore().setJson("room", { code: "ABCD", scores: [1, -2] });
    expect(createStore().getJson("room")).toEqual({ code: "ABCD", scores: [1, -2] });
  });

  test("missing or damaged JSON reads as null", () => {
    const store = createStore();
    expect(store.getJson("room")).toBeNull();
    store.set("room", "{oops");
    expect(store.getJson("room")).toBeNull();
  });
});

describe("falling back to memory", () => {
  test("when reading localStorage itself throws", () => {
    const store = createStore(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(store.get("name")).toBeNull();
    expect(store.set("name", "Sam")).toBe(false);
    expect(store.get("name")).toBe("Sam");
    expect(store.setJson("room", { code: "ABCD" })).toBe(false);
    expect(store.getJson("room")).toEqual({ code: "ABCD" });
    store.remove("name");
    expect(store.get("name")).toBeNull();
  });

  test("a value that didn't fit wins over the older saved one, until a save works again", () => {
    let full = false;
    const area = {
      getItem: (key: string) => localStorage.getItem(key),
      removeItem: (key: string) => localStorage.removeItem(key),
      setItem(key: string, value: string) {
        if (full) throw new DOMException("full", "QuotaExceededError");
        localStorage.setItem(key, value);
      },
    } as Storage;
    const store = createStore(() => area);

    expect(store.set("score", "1")).toBe(true);
    full = true;
    expect(store.set("score", "2")).toBe(false);
    expect(store.get("score")).toBe("2");
    full = false;
    expect(store.set("score", "3")).toBe(true);
    expect(store.get("score")).toBe("3");
    expect(createStore().get("score")).toBe("3");
  });
});
