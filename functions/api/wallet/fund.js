
import { json, preflight, originAllowed, getBearer, authenticate, bodyJson } from "./_shared.js";

const APP_ORIGIN = "https://jc-connect.pages.dev";

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!originAllowed(request)) return json(request, { error: "Origin not allowed" }, 403);

  try {
    const token = getBearer(request);
    if (!token) return json(request, { error: "Please sign in first." }, 401);
    if (!env.PAYSTACK_SECRET_KEY) throw new Error("PAYSTACK_SECRET_KEY is missing");

    const user = await authenticate(token, env);
    if (!user.email) return json(request, { error: "Your JC CONNECT account needs an email address." }, 400);

    const body = await bodyJson(request);
    const amount = Number(body.amount);

    if (!Number.isSafeInteger(amount) || amount < 15 || amount > 5000000) {
      return json(request, { error: "Enter a valid amount between ₦15 and ₦5,000,000." }, 400);
    }
    if (amount % 15 !== 0) {
      return json(request, { error: "The amount must be a multiple of ₦15." }, 400);
    }

    const coins = amount / 15;
    const reference = "JCW_" + crypto.randomUUID().replace(/-/g, "");

    const r = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.PAYSTACK_SECRET_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: user.email,
        amount: amount * 100,
        currency: "NGN",
        reference,
        callback_url: APP_ORIGIN + "/",
        metadata: {
          uid: user.uid,
          coins,
          nairaAmount: amount,
          product: "JC WALLET"
        }
      })
    });

    const d = await r.json().catch(() => ({}));

    if (!r.ok || !d.status || !d.data?.authorization_url) {
      console.error("Paystack initialize failed", r.status, d.message || "Unknown error");
      return json(request, { error: "Could not start payment. Please try again." }, 502);
    }

    return json(request, {
      success: true,
      authorization_url: d.data.authorization_url,
      reference
    });
  } catch (e) {
    console.error("Wallet fund error", e.message);
    return json(request, {
      error: "Payment could not be started. Please check Cloudflare settings and try again."
    }, 500);
  }
}
