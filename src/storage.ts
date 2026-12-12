// All browser storage goes through here. Storage can be blocked, full, or
// missing, so nothing in this file throws: values that can't be saved are kept
// in memory until the page closes.

export interface Store {
  /** The stored text, or null. */
  get(key: string): string | null;
  /** Returns false when the value is only in memory and will be lost when the page closes. */
  set(key: string, value: string): boolean;
  remove(key: string): void;
  /** The stored JSON value, or null if missing or damaged. Validate it: an older version may have written it. */
  getJson(key: string): unknown;
  /** Like `set`, for anything JSON can hold. */
  setJson(key: string, value: unknown): boolean;
}

// github.io is one origin for all of an account's Pages sites, so keys need our name on them.
const PREFIX = "buzzworthy:";

/** Wraps a Storage. `getArea` is a function because just reading `localStorage` throws when it's blocked. */
export function createStore(getArea: () => Storage = () => window.localStorage): Store {
  // Values the real storage refused. They win over what is stored, which is older. null means removed.
  const memory = new Map<string, string | null>();

  function get(key: string): string | null {
    const kept = memory.get(key);
    if (kept !== undefined) return kept;
    try {
      return getArea().getItem(PREFIX + key);
    } catch {
      return null;
    }
  }

  function set(key: string, value: string): boolean {
    try {
      getArea().setItem(PREFIX + key, value);
      memory.delete(key);
      return true;
    } catch {
      memory.set(key, value);
      return false;
    }
  }

  return {
    get,
    set,
    remove(key) {
      try {
        getArea().removeItem(PREFIX + key);
        memory.delete(key);
      } catch {
        memory.set(key, null);
      }
    },
    getJson(key) {
      const text = get(key);
      if (text === null) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    },
    setJson: (key, value) => set(key, JSON.stringify(value)),
  };
}

/** The app's store. */
export const store: Store = createStore();
