
import {
  json,
  preflight,
  originAllowed,
  getBearer,
  authenticate,
  bodyJson,
  googleAccessToken,
  firestoreBase,
  docUrl,
  firestoreHeaders,
  num
} from "./_shared.js";

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") {
    return json(request, { error: "Method not allowed" }, 405);
  }
  if (!originAllowed(request)) {
    return json(request, { error: "Origin not allowed" }, 403);
  }

  try {
    const token = getBearer(request);
    const body = await bodyJson(request);
    const reference = String(body.reference || "");

    if (!token || !/^JCW_[a-f0-9]{32}$/i.test(reference)) {
      return json(request, {
        error: "Valid sign-in and payment reference are required."
      }, 400);
    }

    if (!env.PAYSTACK_SECRET_KEY) {
      throw new Error("PAYSTACK_SECRET_KEY is missing");
    }

    const user = await authenticate(token, env);

    const pr = await fetch(
      "https://api.paystack.co/transaction/verify/" +
      encodeURIComponent(reference),
      {
        headers: {
          Authorization: "Bearer " + env.PAYSTACK_SECRET_KEY
        }
      }
    );

    const pd = await pr.json().catch(() => ({}));
    const payment = pd.data;

    if (!pr.ok || !pd.status || !payment || payment.status !== "success") {
      return json(request, {
        error: "Paystack has not confirmed this payment."
      }, 400);
    }

    const metadata = payment.metadata || {};
    const coins = Number(metadata.coins);
    const nairaAmount = Number(metadata.nairaAmount);

    if (
      payment.reference !== reference ||
      payment.currency !== "NGN" ||
      metadata.uid !== user.uid ||
      metadata.product !== "JC WALLET" ||
      !Number.isSafeInteger(coins) ||
      coins < 1 ||
      !Number.isSafeInteger(nairaAmount) ||
      nairaAmount < 15 ||
      nairaAmount > 5000000 ||
      coins * 15 !== nairaAmount ||
      payment.amount !== nairaAmount * 100
    ) {
      return json(request, {
        error: "Payment details could not be validated."
      }, 400);
    }

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);

    const walletName = docUrl(base, "wallets/" + user.uid);
    const ledgerName = docUrl(
      base,
      "wallets/" + user.uid + "/transactions/" + reference
    );

    const ledgerCheck = await fetch(ledgerName, { headers });

    if (ledgerCheck.ok) {
      return json(request, {
        success: true,
        alreadyCredited: true,
        message: "This payment was already credited."
      });
    }

    if (ledgerCheck.status !== 404) {
      throw new Error("Could not check wallet payment history");
    }

    const wr = await fetch(walletName, { headers });

    if (!wr.ok) {
      throw new Error("Wallet record could not be found");
    }

    const wallet = await wr.json();
    const oldBalance = num(wallet.fields?.coinBalance);

    if (!Number.isSafeInteger(oldBalance) || oldBalance < 0) {
      throw new Error("Wallet balance is invalid");
    }

    const newBalance = oldBalance + coins;

    if (!Number.isSafeInteger(newBalance)) {
      throw new Error("Wallet balance limit reached");
    }

    const now = new Date().toISOString();

    const commit = await fetch(base + ":commit", {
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
              fieldPaths: ["coinBalance", "updatedAt"]
            },
            currentDocument: {
              updateTime: wallet.updateTime
            }
          },
          {
            update: {
              name: ledgerName,
              fields: {
                reference: { stringValue: reference },
                uid: { stringValue: user.uid },
                currency: { stringValue: "NGN" },
                status: { stringValue: "success" },
                amountNaira: {
                  integerValue: String(nairaAmount)
                },
                amountKobo: {
                  integerValue: String(payment.amount)
                },
                coins: {
                  integerValue: String(coins)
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
    });

    if (!commit.ok) {
      const detail = await commit.text();
      const duplicate = await fetch(ledgerName, { headers });

      if (duplicate.ok) {
        return json(request, {
          success: true,
          alreadyCredited: true,
          message: "This payment was already credited."
        });
      }

      console.error(
        "Wallet credit commit failed",
        commit.status,
        detail.slice(0, 350)
      );

      return json(request, {
        error: "Payment was verified, but wallet credit needs a retry. Do not pay again."
      }, 409);
    }

    return json(request, {
      success: true,
      credited: true,
      coins,
      message: "Payment verified and JC Coins credited."
    });

  } catch (e) {
    console.error("Wallet verify error", e.message);

    return json(request, {
      error: "Payment verification could not be completed. Please try again."
    }, 500);
  }
  }
      
