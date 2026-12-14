
import {
  json,
  googleAccessToken,
  firestoreBase,
  docUrl,
  firestoreHeaders,
  num
} from "./wallet/_shared.js";

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifySignature(body, signature, secret) {
  if (!signature || !secret) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );

  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body)
  );

  const expected = toHex(digest);

  if (signature.length !== expected.length) return false;

  let mismatch = 0;

  for (let i = 0; i < expected.length; i++) {
    mismatch |=
      expected.charCodeAt(i) ^
      signature.toLowerCase().charCodeAt(i);
  }

  return mismatch === 0;
}

export async function onRequest({ request, env }) {
  if (request.method !== "POST") {
    return json(
      request,
      { error: "Method not allowed" },
      405
    );
  }

  try {
    if (!env.PAYSTACK_SECRET_KEY) {
      return json(
        request,
        { error: "Webhook not configured" },
        500
      );
    }

    const rawBody = await request.text();

    const signature =
      request.headers.get("x-paystack-signature") || "";

    const validSignature = await verifySignature(
      rawBody,
      signature,
      env.PAYSTACK_SECRET_KEY
    );

    if (!validSignature) {
      return json(
        request,
        { error: "Invalid signature" },
        401
      );
    }

    let event;

    try {
      event = JSON.parse(rawBody);
    } catch {
      return json(
        request,
        { error: "Invalid JSON" },
        400
      );
    }

    if (event.event !== "charge.success") {
      return json(request, {
        received: true,
        ignored: true
      });
    }

    const reference = String(
      event.data?.reference || ""
    );

    if (!/^JCW_[a-f0-9]{32}$/i.test(reference)) {
      return json(request, {
        received: true,
        ignored: true
      });
    }

    // Verify the transaction directly with Paystack.
    const response = await fetch(
      "https://api.paystack.co/transaction/verify/" +
        encodeURIComponent(reference),
      {
        headers: {
          Authorization:
            "Bearer " + env.PAYSTACK_SECRET_KEY
        }
      }
    );

    const result = await response.json().catch(() => ({}));
    const payment = result.data;

    if (
      !response.ok ||
      !result.status ||
      !payment ||
      payment.status !== "success"
    ) {
      return json(
        request,
        { error: "Payment not confirmed" },
        409
      );
    }

    // Validate the JC CONNECT wallet payment details.
    const metadata = payment.metadata || {};

    const uid = String(metadata.uid || "");
    const coins = Number(metadata.coins);
    const amount = Number(metadata.nairaAmount);

    if (
      payment.reference !== reference ||
      payment.currency !== "NGN" ||
      metadata.product !== "JC WALLET" ||
      !uid ||
      !Number.isSafeInteger(coins) ||
      coins < 1 ||
      !Number.isSafeInteger(amount) ||
      amount < 15 ||
      amount > 5000000 ||
      coins * 15 !== amount ||
      payment.amount !== amount * 100
    ) {
      return json(
        request,
        { error: "Invalid wallet payment details" },
        400
      );
    }

    // Connect securely to Firebase Firestore.
    const google = await googleAccessToken(env);

    const base = firestoreBase(google.projectId);

    const headers = firestoreHeaders(
      google.accessToken
    );

    const walletPath = "wallets/" + uid;

    const ledgerPath =
      walletPath + "/transactions/" + reference;

    // REST URLs are used for reading documents.
    const walletUrl = docUrl(base, walletPath);
    const ledgerUrl = docUrl(base, ledgerPath);

    // Firestore commit writes require resource names,
    // NOT full HTTPS URLs.
    const resourceBase =
      "projects/" +
      encodeURIComponent(google.projectId) +
      "/databases/(default)/documents";

    const walletName =
      resourceBase + "/" + walletPath;

    const ledgerName =
      resourceBase + "/" + ledgerPath;

    // Prevent duplicate wallet credits.
    const existing = await fetch(
      ledgerUrl,
      { headers }
    );

    if (existing.ok) {
      return json(request, {
        received: true,
        alreadyCredited: true
      });
    }

    if (existing.status !== 404) {
      throw new Error(
        "Could not check payment history"
      );
    }

    // Read the member's wallet.
    const walletResponse = await fetch(
      walletUrl,
      { headers }
    );

    if (!walletResponse.ok) {
      throw new Error("Wallet record not found");
    }

    const wallet = await walletResponse.json();

    const oldBalance = num(
      wallet.fields?.coinBalance
    );

    if (
      !Number.isSafeInteger(oldBalance) ||
      oldBalance < 0
    ) {
      throw new Error("Invalid wallet balance");
    }

    const newBalance = oldBalance + coins;

    const now = new Date().toISOString();

    // Update wallet and create payment ledger atomically.
    const commit = await fetch(
      base + ":commit",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: walletName,
                fields: {
                  coinBalance: {
                    integerValue: String(newBalance)
                  },
                  updatedAt: {
                    timestampValue: now
                  }
                }
              },
              updateMask: {
                fieldPaths: [
                  "coinBalance",
                  "updatedAt"
                ]
              },
              currentDocument: {
                updateTime: wallet.updateTime
              }
            },
            {
              update: {
                name: ledgerName,
                fields: {
                  reference: {
                    stringValue: reference
                  },
                  uid: {
                    stringValue: uid
                  },
                  currency: {
                    stringValue: "NGN"
                  },
                  status: {
                    stringValue: "success"
                  },
                  amountNaira: {
                    integerValue: String(amount)
                  },
                  amountKobo: {
                    integerValue: String(payment.amount)
                  },
                  coins: {
                    integerValue: String(coins)
                  },
                  source: {
                    stringValue: "paystack_webhook"
                  },
                  createdAt: {
                    timestampValue: now
                  }
                }
              },
              currentDocument: {
                exists: false
              }
            }
          ]
        })
      }
    );

    if (!commit.ok) {
      // Check whether another delivery already credited it.
      const duplicate = await fetch(
        ledgerUrl,
        { headers }
      );

      if (duplicate.ok) {
        return json(request, {
          received: true,
          alreadyCredited: true
        });
      }

      const errorText = await commit.text();

      console.error(
        "Wallet webhook commit failed",
        commit.status,
        errorText.slice(0, 300)
      );

      return json(
        request,
        { error: "Wallet credit needs retry" },
        500
      );
    }

    return json(request, {
      received: true,
      credited: true,
      coins
    });

  } catch (error) {
    console.error(
      "Paystack webhook error",
      error.message
    );

    return json(
      request,
      { error: "Webhook processing failed" },
      500
    );
  }
}
