import { createHmac, timingSafeEqual } from "node:crypto";

const RAZORPAY_API = "https://api.razorpay.com/v1";

export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret: string | null };

/** Returns the Razorpay credentials when both keys are present in the environment. */
export function razorpayConfig(): RazorpayConfig | null {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? null };
}

async function razorpayFetch<T>(config: RazorpayConfig, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`Razorpay ${path} failed (${response.status}): ${typeof json?.error?.description === "string" ? json.error.description : text.slice(0, 200)}`);
  }
  return json as T;
}

export type RazorpayOrder = {
  id: string;
  amount: number;
  status: string;
  receipt: string | null;
  notes: Record<string, string>;
};

export async function createRazorpayOrder(
  config: RazorpayConfig,
  input: { amountPaise: number; receipt: string; notes: Record<string, string> },
): Promise<RazorpayOrder> {
  return razorpayFetch<RazorpayOrder>(config, "/orders", {
    amount: input.amountPaise,
    currency: "INR",
    receipt: input.receipt,
    notes: input.notes,
  });
}

export async function fetchRazorpayOrder(config: RazorpayConfig, orderId: string): Promise<RazorpayOrder> {
  return razorpayFetch<RazorpayOrder>(config, `/orders/${encodeURIComponent(orderId)}`);
}

export type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  status: string;
  notes: Record<string, string>;
};

export async function fetchRazorpayPayment(config: RazorpayConfig, paymentId: string): Promise<RazorpayPayment> {
  return razorpayFetch<RazorpayPayment>(config, `/payments/${encodeURIComponent(paymentId)}`);
}

/** Verifies the checkout handler's signature: HMAC-SHA256 of "order|payment" with the key secret. */
export function verifyCheckoutSignature(
  config: RazorpayConfig,
  input: { orderId: string; paymentId: string; signature: string },
): boolean {
  const expected = createHmac("sha256", config.keySecret).update(`${input.orderId}|${input.paymentId}`).digest("hex");
  const provided = Buffer.from(input.signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return provided.length === expectedBuffer.length && timingSafeEqual(provided, expectedBuffer);
}
