import { MessageCircle, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useAuth } from "../../lib/auth";
import { closeChat, openChat, setChatTab, useChat, type ChatTab } from "../../lib/chat";
import { useAttention } from "../../lib/comms";
import { ErrorBoundary } from "../ErrorBoundary";
import Announcements from "./Announcements";
import Concerns from "./Concerns";
import Messages from "./Messages";

/**
 * Messages, announcements and concerns in a panel that floats over every page,
 * opened from the round button at the bottom right. The panel never grows past the
 * window: it is at most 26rem wide and leaves room for the button below it.
 * Layout gives <main> bottom padding so the button never covers a page's last row or pager.
 */
export default function ChatDock() {
  const { can } = useAuth();
  const { open, tab } = useChat();
  const a = useAttention().data;
  const panel = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const concernsWaiting = can("concern.review") || can("concern.confidential") ? (a?.concerns_to_review ?? 0) : 0;
  const counts: Record<ChatTab, number> = {
    messages: a?.unread_messages ?? 0,
    announcements: a?.announcements_to_ack ?? 0,
    concerns: concernsWaiting,
  };
  const total = counts.messages + counts.announcements + counts.concerns;
  const tabs: { key: ChatTab; label: string; tone: string }[] = [
    { key: "messages", label: "Messages", tone: "bg-red-600 text-white" },
    { key: "announcements", label: "Announcements", tone: "bg-amber-100 text-amber-800" },
    { key: "concerns", label: "Concerns", tone: "bg-amber-100 text-amber-800" },
  ];

  // Opening moves focus into the panel; Escape closes it and returns focus to the button.
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeChat();
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="print:hidden">
      {open && (
        <section
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-label="Chat"
          className="fixed right-5 bottom-24 z-40 flex h-[min(40rem,calc(100vh-8rem))] w-[min(26rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_12px_40px_-8px_rgb(28_25_23/0.28)] outline-none"
        >
          <header className="flex items-center gap-2 bg-brand-600 px-4 py-3 text-white">
            <MessageCircle className="size-5" />
            <h2 className="flex-1 text-sm font-semibold">Chat</h2>
            <button
              type="button"
              onClick={closeChat}
              aria-label="Close chat"
              className="cursor-pointer rounded-md p-1 text-brand-100 hover:bg-white/10 hover:text-white"
            >
              <X className="size-4" />
            </button>
          </header>
          <nav className="flex border-b border-stone-200" aria-label="Chat sections">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-current={tab === t.key || undefined}
                onClick={() => setChatTab(t.key)}
                className={`-mb-px flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 border-b-2 px-1 py-2.5 text-sm whitespace-nowrap ${
                  tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
                }`}
              >
                {t.label}
                {counts[t.key] > 0 && (
                  <span className={`num min-w-5 rounded-full px-1.5 text-center text-xs leading-5 font-semibold ${t.tone}`}>{counts[t.key]}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="flex min-h-0 flex-1 flex-col">
            <ErrorBoundary resetOn={tab}>{tab === "messages" ? <Messages /> : tab === "announcements" ? <Announcements /> : <Concerns />}</ErrorBoundary>
          </div>
        </section>
      )}

      <button
        ref={button}
        type="button"
        onClick={() => (open ? closeChat() : openChat())}
        aria-expanded={open}
        aria-label={open ? "Close chat" : total ? `Open chat, ${total} waiting` : "Open chat"}
        className="fixed right-5 bottom-5 z-40 flex size-14 cursor-pointer items-center justify-center rounded-full bg-brand-600 text-white shadow-[0_6px_20px_-4px_rgb(30_58_110/0.55)] transition-transform hover:scale-105 hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 focus-visible:outline-none active:scale-95"
      >
        {open ? <X className="size-6" /> : <MessageCircle className="size-6" />}
        {!open && total > 0 && (
          <span className="num absolute -top-1 -right-1 min-w-6 rounded-full border-2 border-white bg-red-600 px-1.5 text-center text-xs leading-5 font-semibold text-white">
            {total > 99 ? "99+" : total}
          </span>
        )}
      </button>
    </div>
  );
}
