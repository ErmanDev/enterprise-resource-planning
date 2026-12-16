import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { onNewMessage, onTaskChange } from "./lib/live";
import { onSynced } from "./lib/outbox";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    // Offline, queries pause and keep showing what was loaded last (kept on disk, see lib/cache.ts).
    // gcTime matches that 7-day cache, so it isn't dropped from memory before it's saved.
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true, gcTime: 7 * 86_400_000 },
    // Saves never pause: lib/outbox.ts keeps them on this computer and sends them later.
    mutations: { networkMode: "always" },
  },
});

// Changes made offline just reached the server: refresh what's on screen.
onSynced(() => void queryClient.invalidateQueries());

// A new message: show it, and the unread counts, at once. While the window is hidden, only when it's
// shown again (refetchOnWindowFocus), so an open conversation isn't marked read with nobody looking.
onNewMessage(() => {
  const refetchType = document.hidden ? "none" : "active";
  for (const queryKey of [["comms", "conversations"], ["comms", "messages"], ["dashboard", "attention"]]) void queryClient.invalidateQueries({ queryKey, refetchType });
});

// Someone started, finished or wrote on a task: show it at once.
onTaskChange(() => void queryClient.invalidateQueries({ queryKey: ["tasks"] }));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <HashRouter>
          <App />
        </HashRouter>
      </AuthProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
