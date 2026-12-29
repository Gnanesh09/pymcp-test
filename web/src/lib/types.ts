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

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ChatCard = {
  label: string;
  detail: string;
  reference: string | null;
  href: string | null;
  action: "add" | "update" | "remove" | "clear" | null;
  quantity: number | null;
};

export type ChatReply = { message: string; cards: ChatCard[] };
