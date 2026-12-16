import { createContext, useCallback, useContext, useState, type Dispatch, type SetStateAction } from "react";

// Reopening the app always starts on Home, which closes the screen someone was
// writing in. What they had typed stays here, in memory, until it is sent.
// Home makes a new set per person and role, so nobody sees another's text on a shared phone.

export interface Drafts {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

export function createDrafts(): Drafts {
  const kept = new Map<string, unknown>();
  return { get: (key) => kept.get(key), set: (key, value) => void kept.set(key, value) };
}

export const DraftsContext = createContext<Drafts>(createDrafts());

/** useState that remembers its value after the screen closes. `key` must stay the same while the screen is open. */
export function useDraft<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const drafts = useContext(DraftsContext);
  const [value, setValue] = useState<T>(() => (drafts.get(key) as T | undefined) ?? initial);
  const put = useCallback(
    (change: SetStateAction<T>) => {
      const next = typeof change === "function" ? (change as (cur: T) => T)((drafts.get(key) as T | undefined) ?? initial) : change;
      drafts.set(key, next); // not in an effect: it must also work when the screen has just closed
      setValue(next);
    },
    [drafts, key, initial],
  );
  return [value, put];
}
