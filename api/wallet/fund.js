
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";

function send(res, status, data) {
  return res.status(status)
    .setHeader("Content-Type", "application/json")
    .json(data);
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";

  if (origin === APP_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, { error: "Method not allowed" });
  }

  if (origin !== APP_ORIGIN) {
    return send(res, 403, { error: "Origin not allowed" });
  }

  try {
    const authorization = req.headers.authorization || "";
    const idToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!idToken) {
      return send(res, 401, { error: "Please sign in first." });
    }

    const apiKey = process.env.FIREBASE_API_KEY;
    const secretKey = process.env.PAYSTACK_SECRET_KEY;

    if (!apiKey || !secretKey) {
      throw new Error("Payment server configuration is incomplete.");
    }

    // Verify the signed-in JC CONNECT member.
    const authResponse = await fetch(
      "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
      encodeURIComponent(apiKey),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken })
      }
    );

    const authData = await authResponse.json();
    const user = authData.users && authData.users[0];

    if (!authResponse.ok || !user || !user.localId || !user.email) {
      return send(res, 401, { error: "Authentication failed." });
    }

    // Nigeria launch pricing: ₦15 per JC Coin.
    const amount = Number(req.body && req.body.amount);

    if (!Number.isSafeInteger(amount) || amount < 15 || amount > 5000000) {
      return send(res, 400, {
        error: "Enter a valid amount between ₦15 and ₦5,000,000."
      });
    }

        if (!Number.isSafeInteger(amount) || amount < 100 || amount > 5000000) {
      return send(res, 400, {
        error: "Enter any whole-naira amount from ₦100 to ₦5,000,000."
      });
    }

    const coins = Math.round((amount / 15) * 100) / 100;
      });
    }

    const coins = amount / 15;
    const reference = "JCW_" + crypto.randomUUID().replace(/-/g, "");

    // Paystack amounts are sent in kobo.
    const paymentResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + secretKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: user.email,
          amount: amount * 100,
          currency: "NGN",
          reference,

          // Return to the main JC CONNECT app.
          callback_url: APP_ORIGIN + "/",

          metadata: {
            uid: user.localId,
            coins,
            nairaAmount: amount,
            product: "JC WALLET"
          }
        })
      }
    );

    const paymentData = await paymentResponse.json();

    if (
      !paymentResponse.ok ||
      !paymentData.status ||
      !paymentData.data?.authorization_url
    ) {
      console.error("Paystack initialization failed:", {
        status: paymentResponse.status,
        message: paymentData.message
      });

      return send(res, 502, {
        error: "Could not start payment. Please try again."
      });
    }

    return send(res, 200, {
      success: true,
      authorization_url: paymentData.data.authorization_url,
      reference
    });

  } catch (error) {
    console.error("JC WALLET funding error:", error.message);

    return send(res, 500, {
      error: "Payment could not be started. Please try again."
    });
  }
};
