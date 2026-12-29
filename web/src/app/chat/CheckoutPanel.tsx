import { CreditCard, ShieldCheck } from "lucide-react";
import type { CheckoutReview } from "@/src/lib/types";

const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function inr(paise: number) {
  return price.format(paise / 100);
}

export type PaymentMethod = "agent" | "razorpay";

type Props = {
  review: CheckoutReview;
  busy: boolean;
  onReview: (agentId?: string) => void;
  onPay: (method: PaymentMethod) => void;
};

export default function CheckoutPanel({ review, busy, onReview, onPay }: Props) {
  const { cart, agents, agent_id, policy } = review;
  const total = inr(cart.total_paise);

  return (
    <section aria-label="Checkout review" className="rounded-2xl border border-fuchsia-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <ShieldCheck size={19} className="text-fuchsia-700" aria-hidden /> Review checkout
      </h2>
      <dl className="mt-4 space-y-2 text-sm">
        {cart.items.map((item) => (
          <div key={item.product_id} className="flex justify-between gap-3">
            <dt>{item.quantity} × {item.name}</dt>
            <dd className="shrink-0">{inr(item.line_total_paise)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 text-gray-600">
          <dt>Delivery</dt><dd>{inr(cart.delivery_fee_paise)}</dd>
        </div>
        <div className="flex justify-between border-t border-gray-200 pt-3 font-semibold">
          <dt>Total</dt><dd>{total}</dd>
        </div>
      </dl>

      {agents.length > 0 && (
        <div className="mt-5">
          <label className="block text-sm font-medium" htmlFor="checkout-agent">Purchasing agent</label>
          <select id="checkout-agent" value={agent_id ?? ""} disabled={busy}
            onChange={(event) => onReview(event.target.value || undefined)}
            className="mt-2 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm">
            <option value="">Choose an agent to check its limits</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>{agent.name} · {inr(agent.balance_paise)} available</option>
            ))}
          </select>
          {policy && (
            <p role="status" className={`mt-2 text-sm ${policy.decision === "ALLOW" ? "text-emerald-700" : "text-red-700"}`}>
              {policy.reason || (policy.decision === "ALLOW" ? "This agent can cover the order." : "This agent can’t cover the order.")}
            </p>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {agent_id && policy?.decision === "ALLOW" && (
          <button type="button" onClick={() => onPay("agent")} disabled={busy}
            className="rounded-full bg-fuchsia-700 px-4 py-2 text-sm font-semibold text-white hover:bg-fuchsia-800 disabled:opacity-50">
            Pay {total} with agent balance
          </button>
        )}
        {review.razorpay_available && (
          <button type="button" onClick={() => onPay("razorpay")} disabled={busy}
            className="flex items-center gap-2 rounded-full border border-gray-300 px-4 py-2 text-sm font-semibold hover:bg-gray-100 disabled:opacity-50">
            <CreditCard size={16} aria-hidden /> Pay {total} with Razorpay
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => onReview(agent_id ?? undefined)}
          className="rounded-full px-3 py-2 text-sm font-medium text-fuchsia-800 hover:bg-fuchsia-50 disabled:opacity-50">
          Refresh totals
        </button>
      </div>
      {agents.length === 0 && !review.razorpay_available && (
        <p className="mt-3 text-sm text-gray-600">No payment method is available for this order.</p>
      )}
    </section>
  );
}
