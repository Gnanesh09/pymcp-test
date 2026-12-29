declare global {
  interface Window {
    Razorpay?: new (options: any) => {
      open: () => void;
    };
  }
}

export type Product = {
  id: string;
  name: string;
  brand: string;
  category: string;
  price_paise: number;
  price: number;
  mrp_paise: number;
  rating: number;
  stock: number;
  unit: string;
  description: string;
  image: string;
};

export {};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  product_refs?: string[];
  cart_changed?: boolean;
};

export type ChatCard = {
  label: string;
  detail: string;
  reference: string | null;
  href: string | null;
  action: "add" | "update" | "remove" | "clear" | null;
  quantity: number | null;
  description: string | null;
};

export type CheckoutReview = {
  review_id: string;
  cart: {
    items: { product_id: string; name: string; quantity: number; line_total_paise: number }[];
    delivery_fee_paise: number;
    total_paise: number;
  };
  agents: { id: string; name: string; balance_paise: number }[];
  razorpay_available: boolean;
  agent_id: string | null;
  policy: { decision: string; reason?: string } | null;
};

export type ChatReply = {
  message: string;
  cards: ChatCard[];
  checkout: CheckoutReview | null;
  cart_changed: boolean;
};
