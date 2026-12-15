
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";

function send(res, status, data) {
  return res.status(status)
    .setHeader("Content-Type", "application/json")
    .json(data);
}

function base64url(value) {
  return Buffer.from(value).toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Firebase service account missing");

  const json = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");

  const account = JSON.parse(json);

  if (!account.client_email || !account.private_key) {
    throw new Error("Incomplete Firebase service account");
  }

  account.private_key = account.private_key.replace(/\\n/g, "\n");
  return account;
}

async function authenticate(idToken) {
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
    encodeURIComponent(process.env.FIREBASE_API_KEY),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );

  const data = await response.json().catch(() => ({}));
  const user = data.users && data.users[0];

  if (!response.ok || !user || !user.localId) {
    throw new Error("Sign-in verification failed");
  }

  return user.localId;
}

async function googleToken(account) {
  const now = Math.floor(Date.now() / 1000);

  const header = base64url(JSON.stringify({
    alg: "RS256",
    typ: "JWT"
  }));

  const payload = base64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));

  const unsigned = header + "." + payload;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();

  const assertion = unsigned + "." +
    signer.sign(account.private_key, "base64url");

  const response = await fetch(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.access_token) {
    throw new Error("Firebase server authorization failed");
  }

  return data.access_token;
}

function fieldValue(field) {
  if (!field) return 0;
  return Number(field.integerValue || field.doubleValue || 0);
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

    const reference = String(req.body?.reference || "");

    if (!idToken || !/^JCW_[a-f0-9]{32}$/i.test(reference)) {
      return send(res, 400, {
        error: "Valid sign-in and payment reference are required."
      });
    }

    const secret = process.env.PAYSTACK_SECRET_KEY;
    const apiKey = process.env.FIREBASE_API_KEY;

    if (!secret || !apiKey) {
      throw new Error("Payment server configuration is incomplete");
    }

    const uid = await authenticate(idToken);

    const paystackResponse = await fetch(
      "https://api.paystack.co/transaction/verify/" +
      encodeURIComponent(reference),
      {
        headers: {
          Authorization: "Bearer " + secret
        }
      }
    );

    const paystack = await paystackResponse.json().catch(() => ({}));
    const payment = paystack.data;

    if (!paystackResponse.ok || !paystack.status ||
        !payment || payment.status !== "success") {
      return send(res, 400, {
        error: "Paystack has not confirmed this payment."
      });
    }

    const metadata = payment.metadata || {};
    const coins = Number(metadata.coins);
    const nairaAmount = Number(metadata.nairaAmount);

    if (
      payment.reference !== reference ||
      payment.currency !== "NGN" ||
      metadata.uid !== uid ||
      metadata.product !== "JC WALLET" ||
      !Number.isFinite(coins) ||
      coins < 0.01 ||
      Math.round(coins * 100) !== coins * 100 ||
      !Number.isSafeInteger(nairaAmount) ||
      nairaAmount < 100 ||
      nairaAmount > 5000000 ||
      Math.round((nairaAmount / 15) * 100) / 100 !== coins ||
            payment.amount !== nairaAmount * 100
    ) {
      return send(res, 400, {
        error: "Payment details could not be validated."
      });
    }

    const account = getServiceAccount();
    const projectId = process.env.FIREBASE_PROJECT_ID || account.project_id;

    if (!projectId || account.project_id !== projectId) {
      throw new Error("Firebase project configuration mismatch");
    }

    const accessToken = await googleToken(account);

    const base =
      "https://firestore.googleapis.com/v1/projects/" +
      encodeURIComponent(projectId) +
      "/databases/(default)/documents";

    // Full URLs are used for Firestore REST requests.
    const walletUrl = base + "/wallets/" + encodeURIComponent(uid);
    const ledgerUrl = walletUrl + "/transactions/" +
      encodeURIComponent(reference);

    // Commit resource names must start with projects/, not https://.
    const walletResourceName =
      "projects/" + projectId +
      "/databases/(default)/documents/wallets/" +
      uid;

    const ledgerResourceName =
      walletResourceName + "/transactions/" + reference;

    const headers = {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json"
    };

    const ledgerCheck = await fetch(ledgerUrl, { headers });

    if (ledgerCheck.ok) {
      return send(res, 200, {
        success: true,
        alreadyCredited: true,
        message: "This payment was already credited."
      });
    }

    if (ledgerCheck.status !== 404) {
      throw new Error("Could not check wallet payment history");
    }

    const walletResponse = await fetch(walletUrl, { headers });

    if (!walletResponse.ok) {
      throw new Error("Wallet record could not be found");
    }

    const wallet = await walletResponse.json();
    const oldBalance = fieldValue(wallet.fields?.coinBalance);

       if (!Number.isFinite(oldBalance) || oldBalance < 0) {
      throw new Error("Wallet balance is invalid");
    }

     const newBalance = Math.round((oldBalance + coins) * 100) / 100;

    if (!Number.isFinite(newBalance)) {
      throw new Error("Wallet balance limit reached");
    }

    const now = new Date().toISOString();

    const commitResponse = await fetch(base + ":commit", {
      method: "POST",
      headers,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: walletResourceName,
              fields: {
                               coinBalance: Number.isInteger(newBalance)
                  ? { integerValue: String(newBalance) }
                  : { doubleValue: newBalance },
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
              name: ledgerResourceName,
              fields: {
                reference: { stringValue: reference },
                uid: { stringValue: uid },
                currency: { stringValue: "NGN" },
                status: { stringValue: "success" },
                amountNaira: {
                  integerValue: String(nairaAmount)
                },
                amountKobo: {
                  integerValue: String(payment.amount)
                },
                                coins: Number.isInteger(coins)
                  ? { integerValue: String(coins) }
                  : { doubleValue: coins },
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

    if (!commitResponse.ok) {
      const details = await commitResponse.text();

      const duplicateCheck = await fetch(ledgerUrl, { headers });

      if (duplicateCheck.ok) {
        return send(res, 200, {
          success: true,
          alreadyCredited: true,
          message: "This payment was already credited."
        });
      }

      console.error("Wallet credit commit failed:", {
        status: commitResponse.status,
        details: details.slice(0, 300)
      });

      return send(res, 409, {
        error: "Payment was verified, but wallet credit needs a retry. Do not pay again."
      });
    }

    return send(res, 200, {
      success: true,
      credited: true,
      coins,
      message: "Payment verified and JC Coins credited."
    });

  } catch (error) {
    console.error("JC WALLET verification error:", error.message);

    return send(res, 500, {
      error: "Payment verification could not be completed. Please try again."
    });
  }
};
