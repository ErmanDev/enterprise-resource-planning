import { AppState } from "react-native";
import { supabase } from "./supabase";

// New messages and tasks show up by themselves: the server pings the person's
// own Realtime topic when one is saved (see the live_messages and live_tasks
// migrations), and the screens then load it. The ping itself holds no content.

let employeeId: string | null = null;
let channel: ReturnType<typeof supabase.channel> | null = null;
type Listeners = Set<() => void>;
const messageListeners: Listeners = new Set();
const taskListeners: Listeners = new Set();
const ring = (listeners: Listeners) => {
  // In the background nobody is looking (an open conversation would be marked read); it rings when the app is back.
  if (AppState.currentState !== "background") listeners.forEach((l) => l());
};
const ringAll = () => {
  ring(messageListeners);
  ring(taskListeners);
};
const listenWith = (listeners: Listeners) => (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Called when a message arrives, and after a (re)connect or coming back to the app in case one came meanwhile. */
export const onNewMessage = listenWith(messageListeners);
/** Called when a task of mine is added or changed, and after a (re)connect or coming back to the app. */
export const onTaskChange = listenWith(taskListeners);

/** Whose messages and tasks to listen for; null when nobody has a live login. */
export function setLiveUser(id: string | null) {
  if (id === employeeId) return;
  employeeId = id;
  const old = channel;
  channel = null;
  if (old) void supabase.removeChannel(old);
  if (id) void listen(id);
}

async function listen(id: string) {
  await supabase.realtime.setAuth(); // the topic is private: join with the person's login
  if (id !== employeeId || channel) return;
  const c = supabase
    .channel(`inbox:${id}`, { config: { private: true } })
    .on("broadcast", { event: "message" }, () => ring(messageListeners))
    .on("broadcast", { event: "task" }, () => ring(taskListeners));
  channel = c;
  c.subscribe((status) => {
    if (status === "SUBSCRIBED") ringAll();
    // A dropped connection rejoins by itself. A channel the server closed (the login ran out while asleep) doesn't.
    if (status === "CLOSED" && channel === c) {
      channel = null;
      setTimeout(() => {
        if (id === employeeId && !channel) void listen(id);
      }, 5_000);
    }
  });
}

// Phones cut the connection of an app in the background: look again when it's back in front.
AppState.addEventListener("change", (s) => {
  if (s === "active") ringAll();
});
