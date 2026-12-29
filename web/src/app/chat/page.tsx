"use client";

import { SignedIn, SignedOut } from "@clerk/nextjs";
import { ArrowLeft, ArrowUp, ShoppingBag, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useUmonApi } from "@/src/lib/api";
import type { ChatCard, ChatTurn } from "@/src/lib/types";

type Entry = ChatTurn & { cards?: ChatCard[] };

const prompts = ["Suggest snacks under ₹200", "Show my cart", "Where are my orders?"];

function actionLabel(card: ChatCard) {
  switch (card.action) {
    case "add": return `Add ${card.quantity ?? 1} to cart`;
    case "update": return `Set quantity to ${card.quantity}`;
    case "remove": return "Remove item";
    case "clear": return "Confirm clear cart";
  }
}

function StoreChat() {
  const api = useUmonApi();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const end = useRef<HTMLDivElement>(null);
  const requestInFlight = useRef(false);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [entries, busy, error]);

  async function send(message: string) {
    const content = message.trim();
    if (!content || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    setDraft("");
    setEntries([...entries, { role: "user", content }]);
    try {
      const history = entries.slice(-10).map(({ role, content, cards }) => ({
        role,
        content: [content, ...(cards?.map((card) => `${card.label} (${card.reference ?? ""})`) ?? [])]
          .join("\n").slice(0, 1800),
      }));
      const reply = await api.chat(content, history);
      setEntries((previous) => [...previous, {
        role: "assistant", content: reply.message, cards: reply.cards,
      }]);
    } catch (cause) {
      setEntries(entries);
      setDraft(content);
      setError(cause instanceof Error ? cause.message : "The assistant could not respond.");
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  async function apply(card: ChatCard, key: string) {
    if (requestInFlight.current || completed[key]) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const id = card.reference!;
      const quantity = card.quantity ?? 1;
      switch (card.action) {
        case "add": await api.addToCart(id, quantity); break;
        case "update": await api.updateCartItem(id, quantity); break;
        case "remove": await api.removeCartItem(id); break;
        case "clear": await api.clearCart(); break;
        default: return;
      }
      setCompleted((previous) => ({ ...previous, [key]: true }));
      setEntries((previous) => [...previous, {
        role: "assistant",
        content: card.action === "clear" ? "Your cart is empty." : `Cart updated for ${card.label}.`,
      }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The cart could not be updated.");
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-65px)] w-full max-w-3xl flex-col px-4">
      {entries.length === 0 && (
        <section className="mx-auto my-auto w-full max-w-xl py-16 text-center">
          <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-fuchsia-100 text-fuchsia-700">
            <Sparkles size={26} aria-hidden />
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">What are you shopping for?</h1>
          <p className="mt-3 text-sm text-gray-600">Find products, build your cart, or check on an order.</p>
          <div className="mt-7 flex flex-wrap justify-center gap-2">
            {prompts.map((prompt) => (
              <button key={prompt} type="button" onClick={() => void send(prompt)} disabled={busy}
                className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm hover:border-fuchsia-400">
                {prompt}
              </button>
            ))}
          </div>
        </section>
      )}
      <div role="log" aria-label="Shopping conversation" className="flex flex-col gap-5 py-6">
        {entries.map((entry, index) => (
          <article key={index} aria-label={entry.role === "user" ? "You" : "Umon AI"}
            className={entry.role === "user"
              ? "max-w-[85%] self-end rounded-2xl bg-fuchsia-100 px-4 py-3 text-gray-900"
              : "w-full rounded-2xl border border-gray-200 bg-white px-4 py-4 shadow-sm"}>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{entry.content}</p>
            {entry.cards?.map((card, cardIndex) => {
              const key = `${index}-${cardIndex}`;
              return (
                <div key={key} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-100 bg-gray-50 p-3">
                  <div className="min-w-0 break-words">
                    <p className="text-sm font-semibold">{card.label}</p>
                    <p className="text-xs text-gray-600">{card.detail}</p>
                  </div>
                  {card.action && (
                    <button type="button" disabled={busy || completed[key]} onClick={() => void apply(card, key)}
                      className="rounded-full bg-fuchsia-700 px-3 py-2 text-xs font-semibold text-white hover:bg-fuchsia-800 disabled:opacity-50">
                      {completed[key] ? "Done" : actionLabel(card)}
                    </button>
                  )}
                  {card.href && <Link href={card.href} className="text-sm font-semibold text-fuchsia-800 underline">Open {card.label.toLowerCase()}</Link>}
                </div>
              );
            })}
          </article>
        ))}
        {busy && <p role="status" className="text-sm text-gray-600">Working on it…</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="sticky bottom-0 mt-auto bg-gray-50 pb-5 pt-3">
        <div className="flex items-center gap-2 rounded-2xl border border-gray-300 bg-white p-2 shadow-sm focus-within:border-fuchsia-500">
          <input aria-label="Message Umon AI" placeholder="Ask Umon AI…" maxLength={1800}
            value={draft} onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1 px-3 py-2 text-sm outline-none" />
          <button aria-label="Send message" type="submit" disabled={busy || !draft.trim()}
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-fuchsia-700 text-white hover:bg-fuchsia-800 disabled:opacity-40">
            <ArrowUp size={19} aria-hidden />
          </button>
        </div>
      </form>
    </div>
  );
}

export default function ChatPage() {
  return (
    <main className="min-h-dvh bg-gray-50 text-gray-900">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-4">
          <Link href="/" className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-fuchsia-700">
            <ArrowLeft size={17} aria-hidden /> Store
          </Link>
          <div className="flex items-center gap-2 font-semibold"><Sparkles size={18} className="text-fuchsia-700" aria-hidden /> Umon AI</div>
          <SignedIn>
            <Link href="/cart" className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-fuchsia-700">
              <ShoppingBag size={17} aria-hidden /> Cart
            </Link>
          </SignedIn>
        </div>
      </header>
      <SignedIn><StoreChat /></SignedIn>
      <SignedOut>
        <div className="mx-auto max-w-sm px-4 py-20 text-center">
          <h1 className="text-2xl font-semibold">Sign in to chat with Umon AI</h1>
          <Link href="/sign-in?redirect_url=%2Fchat" className="mt-5 inline-block rounded-full bg-fuchsia-700 px-5 py-2 text-sm font-semibold text-white">Sign in</Link>
        </div>
      </SignedOut>
    </main>
  );
}
