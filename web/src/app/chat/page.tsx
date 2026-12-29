"use client";

import { SignedIn, SignedOut } from "@clerk/nextjs";
import { ArrowLeft, ArrowUp, ShoppingBag, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useUmonApi } from "@/src/lib/api";
import type { ChatCard, ChatTurn, CheckoutReview } from "@/src/lib/types";

import CheckoutPanel, { inr } from "./CheckoutPanel";
import type { PaymentMethod } from "./CheckoutPanel";

type Entry = ChatTurn & { cards?: ChatCard[] };

const prompts = ["What do I need to make chapatis?", "Find snacks under ₹200", "Track my orders"];

type RazorpayReceipt = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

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
  const [review, setReview] = useState<CheckoutReview | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const end = useRef<HTMLDivElement>(null);
  const requestInFlight = useRef(false);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [entries, busy, error, review]);

  async function send(message: string) {
    const content = message.trim();
    if (!content || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    setDraft("");
    setEntries([...entries, { role: "user", content }]);
    try {
      const history = entries.slice(-10).map(({ role, content, cards, cart_changed }) => ({
        role,
        cart_changed,
        product_refs: cards?.flatMap((card) => card.action === "add" && card.reference ? [card.reference] : []),
        content: [content, ...(cards?.map((card) => `${card.label} (${card.reference ?? ""})`) ?? [])]
          .join("\n").slice(0, 1800),
      }));
      const reply = await api.chat(content, history);
      if (reply.cart_changed || reply.checkout) setReview(reply.checkout);
      setEntries((previous) => [...previous, {
        role: "assistant", content: reply.message, cards: reply.cards, cart_changed: reply.cart_changed,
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
      const id = card.reference ?? "";
      if (!id && card.action !== "clear") throw new Error("Ask me to find that item again.");
      const quantity = card.quantity ?? 1;
      switch (card.action) {
        case "add": await api.addToCart(id, quantity); break;
        case "update": await api.updateCartItem(id, quantity); break;
        case "remove": await api.removeCartItem(id); break;
        case "clear": await api.clearCart(); break;
        default: return;
      }
      setReview(null);
      setCompleted((previous) => ({ ...previous, [key]: true }));
      setEntries((previous) => [...previous, {
        role: "assistant",
        cart_changed: true,
        content: card.action === "clear" ? "Your cart is empty." : `Cart updated for ${card.label}.`,
      }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The cart could not be updated.");
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  async function refreshCheckout(agentId?: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setError("");
    setBusy(true);
    try {
      setReview(await api.reviewCheckout(agentId));
    } catch (cause) {
      setReview(null);
      setError(cause instanceof Error ? cause.message : "Checkout review could not be loaded.");
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  function paymentMessage(content: string, orderId?: string) {
    setEntries((previous) => [...previous, {
      role: "assistant", content,
      cards: orderId ? [{
        label: "Order receipt", reference: orderId, detail: orderId, href: "/orders",
        action: null, quantity: null, description: null,
      }] : undefined,
    }]);
  }

  async function pay(method: PaymentMethod) {
    if (requestInFlight.current || !review) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    const total = inr(review.cart.total_paise);
    let paymentSubmitted = false;
    try {
      if (method === "agent") {
        if (!review.agent_id || review.policy?.decision !== "ALLOW") return;
        paymentSubmitted = true;
        const result = await api.checkoutWithAgentBalance(review.agent_id, true, review.review_id);
        setReview(null);
        if (result.success && result.order?.id) {
          paymentMessage(`You paid ${total} with agent balance. Your order is confirmed.`, result.order.id);
        } else {
          paymentMessage(result.policy?.reason || "The purchasing agent could not complete this order.");
        }
        return;
      }

      const Razorpay = window.Razorpay;
      if (!Razorpay) throw new Error("Razorpay is still loading. Try again in a moment.");
      const order = await api.createRazorpayCheckout(review.review_id);
      const receipt = await new Promise<RazorpayReceipt | null>((resolve) => {
        const checkout = new Razorpay({
          key: order.key_id,
          amount: order.amount_paise,
          currency: order.currency,
          name: "Umon Mart",
          order_id: order.razorpay_order_id,
          handler: (response: RazorpayReceipt) => resolve(response),
          modal: { ondismiss: () => resolve(null) },
          theme: { color: "#a21caf" },
        });
        checkout.open();
      });

      if (!receipt) {
        paymentMessage("Razorpay was closed. Check your orders if you completed payment.");
        setReview(null);
        return;
      }

      paymentSubmitted = true;
      setReview(null);
      const result = await api.verifyRazorpayCheckout({
        payment_id: order.payment_id,
        ...receipt,
      });
      if (result.success && ["PAID", "CONFIRMED"].includes(result.status)) {
        paymentMessage(`You paid ${total} with Razorpay. Your order is confirmed.`, result.order_id);
      } else {
        paymentMessage("Check your order for the latest payment and fulfillment status.", result.order_id);
      }
    } catch (cause) {
      if (paymentSubmitted) setReview(null);
      const message = cause instanceof Error ? cause.message : "Checkout failed.";
      setError(paymentSubmitted ? `${message} Check your orders before retrying payment.` : message);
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
          <p className="mt-3 text-sm text-gray-600">Tell me what you need. I can find products, build your basket, and help you check out.</p>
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
                    {card.description && <p className="mt-1 max-w-md text-sm text-gray-700">{card.description}</p>}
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
        {review && (
          <CheckoutPanel review={review} busy={busy} onReview={(agentId) => void refreshCheckout(agentId)}
            onPay={(method) => void pay(method)} />
        )}
        {busy && <p role="status" className="text-sm text-gray-600">Working on it…</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="sticky bottom-0 mt-auto bg-gray-50 pb-5 pt-3">
        {entries.length > 0 && !review && (
          <button type="button" disabled={busy} onClick={() => void refreshCheckout()}
            className="mb-2 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-fuchsia-800 hover:bg-fuchsia-50 disabled:opacity-50">
            Review checkout
          </button>
        )}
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
