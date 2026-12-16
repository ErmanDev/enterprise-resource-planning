import { useSyncExternalStore } from "react";

// The chat panel (components/comms/ChatDock.tsx) floats over every page.
// Anything can open it on a tab, e.g. the dashboard's "unread messages" line.

export type ChatTab = "messages" | "announcements" | "concerns";
interface ChatState {
  open: boolean;
  tab: ChatTab;
}

let state: ChatState = { open: false, tab: "messages" };
const listeners = new Set<() => void>();
function set(next: Partial<ChatState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export const openChat = (tab?: ChatTab) => set({ open: true, ...(tab ? { tab } : {}) });
export const closeChat = () => set({ open: false });
export const setChatTab = (tab: ChatTab) => set({ tab });

export function useChat(): ChatState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}
