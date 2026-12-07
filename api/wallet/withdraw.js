
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";
const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";
const ALLOWED_BANK_CODES = new Set(["057", "044", "058", "011", "033"]);

function send(res, status, data) {
  return res.status(status)
    .setHeader("Content-Type", "application/json")
    .json(data);
}

function docUrl(base, path) {
  return base + "/" + path.split("/").map(encodeURIComponent).join("/");
}

function fieldNumber(field) {
  if (!field) return 0;
  return Number(field.integerValue || field.doubleValue || 0);
}

function fieldString(field) {
  return field?.stringValue || "";
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Firebase service account is missing.");

  const account = JSON.parse(
    raw.trim().startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8")
  );

  if (!account.client_email || !account.private_key || !account.project_id) {
    throw new Error("Firebase service account is incomplete.");
  }

  account.private_key = account.private_key.replace(/\\n/g, "\n");
  return account;
}

async function authenticate(idToken) {
  const key = process.env.FIREBASE_API_KEY;
  if (!key) throw new Error("Firebase API key is missing.");

  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
      encodeURIComponent(key),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );

  const data = await response.json().catch(() => ({}));
  const user = data.users?.[0];

  if (!response.ok || !user?.localId) {
    throw new Error("Please sign in to JC CONNECT again.");
  }

  return user.localId;
}

function base64url(value) {
  return Buffer.from(value).toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function googleAccessToken(account) {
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

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.access_token) {
    throw new Error("Firebase server authorization failed.");
  }

  return data.access_token;
}

async function readDoc(url, headers) {
  const response = await fetch(url, { headers });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error("Wallet or payout record could not be read.");
  }

  return response.json();
}

async function resolveBank(secret, bankCode, accountNumber) {
  if (!ALLOWED_BANK_CODES.has(bankCode)) {
    throw new Error("That bank is not enabled for the current test.");
  }

  if (!/^\d{10}$/.test(accountNumber)) {
    throw new Error("Enter a valid 10-digit Nigerian account number.");
  }

  const url = new URL("https://api.paystack.co/bank/resolve");
  url.searchParams.set("account_number", accountNumber);
  url.searchParams.set("bank_code", bankCode);

  const response = await fetch(url.toString(), {
    headers: {
      Authorization: "Bearer " + secret
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.status || !data.data?.account_name) {
    throw new Error(
      data.message || "Paystack could not verify this bank account."
    );
  }

  if (String(data.data.account_number || "") !== accountNumber) {
    throw new Error("The verified account number did not match.");
  }

  return {
    accountName: String(data.data.account_name),
    accountNumber,
    bankCode
  };
}

async function commitWrites(base, headers, writes) {
  const response = await fetch(base + ":commit", {
    method: "POST",
    headers,
    body: JSON.stringify({ writes })
  });

  if (!response.ok) {
    const detail = await response.text();
    const error = new Error("Wallet transaction could not be committed.");
    error.detail = detail.slice(0, 500);
    throw error;
  }
}

async function updatePayoutStatus(
  base,
  headers,
  payoutUrl,
  status,
  extraFields = {}
) {
  const payout = await readDoc(payoutUrl, headers);
  if (!payout) throw new Error("Withdrawal record was not found.");

  const now = new Date().toISOString();

  const fields = {
    status: { stringValue: status },
    updatedAt: { timestampValue: now },
    ...extraFields
  };

  await commitWrites(base, headers, [{
    update: {
      name: payoutUrl,
      fields
    },
    updateMask: {
      fieldPaths: Object.keys(fields)
    },
    currentDocument: {
      updateTime: payout.updateTime
    }
  }]);
}

async function refundReservedAmount(
  base,
  headers,
  walletUrl,
  payoutUrl,
  amountNaira
) {
  const [wallet, payout] = await Promise.all([
    readDoc(walletUrl, headers),
    readDoc(payoutUrl, headers)
  ]);

  if (!wallet || !payout) {
    throw new Error("Could not reconcile the failed withdrawal.");
  }

  const currentStatus = fieldString(payout.fields?.status);

  if (currentStatus === "failed" || currentStatus === "refunded") {
    return fieldNumber(wallet.fields?.platformEarningsNaira);
  }

  const available = fieldNumber(wallet.fields?.platformEarningsNaira);
  const reserved = fieldNumber(wallet.fields?.reservedPlatformEarningsNaira);

  const nextAvailable =
    Math.round((available + amountNaira) * 100) / 100;

  const nextReserved =
    Math.max(0, Math.round((reserved - amountNaira) * 100) / 100);

  const now = new Date().toISOString();

  await commitWrites(base, headers, [
    {
      update: {
        name: walletUrl,
        fields: {
          platformEarningsNaira: {
            doubleValue: nextAvailable
          },
          reservedPlatformEarningsNaira: {
            doubleValue: nextReserved
          },
          updatedAt: {
            timestampValue: now
          }
        }
      },
      updateMask: {
        fieldPaths: [
          "platformEarningsNaira",
          "reservedPlatformEarningsNaira",
          "updatedAt"
        ]
      },
      currentDocument: {
        updateTime: wallet.updateTime
      }
    },
    {
      update: {
        name: payoutUrl,
        fields: {
          status: { stringValue: "refunded" },
          failureReason: {
            stringValue:
              "Paystack reported that the transfer failed or was reversed."
          },
          refundedAt: { timestampValue: now },
          updatedAt: { timestampValue: now }
        }
      },
      updateMask: {
        fieldPaths: [
          "status",
          "failureReason",
          "refundedAt",
          "updatedAt"
        ]
      },
      currentDocument: {
        updateTime: payout.updateTime
      }
    }
  ]);

  return nextAvailable;
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";

  if (origin === APP_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      error: "Method not allowed"
    });
  }

  if (origin !== APP_ORIGIN) {
    return send(res, 403, {
      error: "Origin not allowed"
    });
  }

  try {
    const authorization = req.headers.authorization || "";

    const idToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!idToken) {
      return send(res, 401, {
        error: "Please sign in first."
      });
    }

    const uid = await authenticate(idToken);

    if (uid !== OWNER_UID) {
      return send(res, 403, {
        error: "Owner withdrawals are restricted to the JC CONNECT owner account."
      });
    }

    const secret = process.env.PAYSTACK_SECRET_KEY || "";

    if (!secret.startsWith("sk_test_")) {
      return send(res, 503, {
        error: "Withdrawals are locked unless the Vercel Paystack key is in Test Mode."
      });
    }

    const action = String(req.body?.action || "");
    const bankCode = String(req.body?.bankCode || "");
    const accountNumber = String(req.body?.accountNumber || "").trim();

    const account = getServiceAccount();
    const projectId =
      process.env.FIREBASE_PROJECT_ID || account.project_id;

    if (!projectId || account.project_id !== projectId) {
      throw new Error("Firebase project configuration mismatch.");
    }

    const accessToken = await googleAccessToken(account);

    const headers = {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json"
    };

    const base =
      "https://firestore.googleapis.com/v1/projects/" +
      encodeURIComponent(projectId) +
      "/databases/(default)/documents";

    const walletUrl = docUrl(
      base,
      "wallets/" + OWNER_UID
    );

    // ======================================
    // ACTION 1: VERIFY BANK ACCOUNT
    // ======================================

    if (action === "resolve") {
      const verified = await resolveBank(
        secret,
        bankCode,
        accountNumber
      );

      return send(res, 200, {
        success: true,
        bankCode: verified.bankCode,
        accountNumber: verified.accountNumber,
        accountName: verified.accountName
      });
    }

    // ======================================
    // ACTION 2: REQUEST WITHDRAWAL
    // ======================================

    if (action === "request") {
      const amountNaira = Number(req.body?.amountNaira);
      const requestId = String(req.body?.requestId || "");

      if (
        !Number.isSafeInteger(amountNaira) ||
        amountNaira < 100 ||
        amountNaira > 5000000
      ) {
        return send(res, 400, {
          error: "Enter a whole-naira amount from ₦100 to ₦5,000,000."
        });
      }

      if (!/^[a-f0-9]{32}$/i.test(requestId)) {
        return send(res, 400, {
          error: "Invalid withdrawal request. Please try again."
        });
      }

      const reference = "JCPO_" + requestId.toUpperCase();

      const payoutUrl = docUrl(
        base,
        "wallets/" + OWNER_UID + "/withdrawals/" + reference
      );

      // Prevent duplicate withdrawal requests.
      const previous = await readDoc(payoutUrl, headers);

      if (previous) {
        const wallet = await readDoc(walletUrl, headers);

        return send(res, 200, {
          success: true,
          alreadySubmitted: true,
          reference,
          status: fieldString(previous.fields?.status),
          availableOwnerEarningsNaira:
            fieldNumber(wallet?.fields?.platformEarningsNaira),
          message:
            "This withdrawal request already exists. Check its status; do not submit it again."
        });
      }

      const verified = await resolveBank(
        secret,
        bankCode,
        accountNumber
      );

      // Create Paystack transfer recipient.
      const recipientResponse = await fetch(
        "https://api.paystack.co/transferrecipient",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + secret,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            type: "nuban",
            name: verified.accountName,
            account_number: verified.accountNumber,
            bank_code: verified.bankCode,
            currency: "NGN"
          })
        }
      );

      const recipientData =
        await recipientResponse.json().catch(() => ({}));

      if (
        !recipientResponse.ok ||
        !recipientData.status ||
        !recipientData.data?.recipient_code
      ) {
        return send(res, 502, {
          error:
            recipientData.message ||
            "Paystack could not create a test transfer recipient."
        });
      }

      const wallet = await readDoc(walletUrl, headers);

      if (!wallet) {
        return send(res, 409, {
          error: "The owner wallet is not initialized."
        });
      }

      const available =
        fieldNumber(wallet.fields?.platformEarningsNaira);

      const reserved =
        fieldNumber(wallet.fields?.reservedPlatformEarningsNaira);

      if (!Number.isFinite(available) || available < amountNaira) {
        return send(res, 400, {
          error: "Insufficient available JC CONNECT owner earnings."
        });
      }

      const nextAvailable =
        Math.round((available - amountNaira) * 100) / 100;

      const nextReserved =
        Math.round((reserved + amountNaira) * 100) / 100;

      const now = new Date().toISOString();

      // Reserve funds and create payout record atomically.
      try {
        await commitWrites(base, headers, [
          {
            update: {
              name: walletUrl,
              fields: {
                platformEarningsNaira: {
                  doubleValue: nextAvailable
                },
                reservedPlatformEarningsNaira: {
                  doubleValue: nextReserved
                },
                updatedAt: {
                  timestampValue: now
                }
              }
            },
            updateMask: {
              fieldPaths: [
                "platformEarningsNaira",
                "reservedPlatformEarningsNaira",
                "updatedAt"
              ]
            },
            currentDocument: {
              updateTime: wallet.updateTime
            }
          },
          {
            update: {
              name: payoutUrl,
              fields: {
                reference: { stringValue: reference },
                amountNaira: {
                  integerValue: String(amountNaira)
                },
                amountKobo: {
                  integerValue: String(amountNaira * 100)
                },
                currency: { stringValue: "NGN" },
                status: { stringValue: "initiating" },
                bankCode: { stringValue: verified.bankCode },
                accountName: {
                  stringValue: verified.accountName
                },
                accountLast4: {
                  stringValue: verified.accountNumber.slice(-4)
                },
                recipientCode: {
                  stringValue: recipientData.data.recipient_code
                },
                mode: { stringValue: "test" },
                createdAt: { timestampValue: now },
                updatedAt: { timestampValue: now }
              }
            },
            currentDocument: {
              exists: false
            }
          }
        ]);
      } catch (error) {
        const duplicate = await readDoc(
          payoutUrl,
          headers
        ).catch(() => null);

        if (duplicate) {
          const latestWallet = await readDoc(walletUrl, headers);

          return send(res, 200, {
            success: true,
            alreadySubmitted: true,
            reference,
            status: fieldString(duplicate.fields?.status),
            availableOwnerEarningsNaira:
              fieldNumber(latestWallet?.fields?.platformEarningsNaira),
            message:
              "This withdrawal request already exists. Check its status; do not submit it again."
          });
        }

        throw error;
      }

      // Send transfer to Paystack.
      let transferResponse;
      let transferData;

      try {
        transferResponse = await fetch(
          "https://api.paystack.co/transfer",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + secret,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              source: "balance",
              amount: amountNaira * 100,
              recipient: recipientData.data.recipient_code,
              reason: "JC CONNECT owner platform commission",
              reference
            })
          }
        );

        transferData =
          await transferResponse.json().catch(() => ({}));

      } catch (networkError) {
        await updatePayoutStatus(
          base,
          headers,
          payoutUrl,
          "unknown"
        ).catch(() => {});

        return send(res, 202, {
          success: true,
          reference,
          status: "unknown",
          availableOwnerEarningsNaira: nextAvailable,
          message:
            "Paystack's response was interrupted. The amount remains reserved. Check transfer status before trying again."
        });
      }

      if (!transferResponse.ok || !transferData.status) {
        const restored = await refundReservedAmount(
          base,
          headers,
          walletUrl,
          payoutUrl,
          amountNaira
        );

        return send(res, 502, {
          success: false,
          reference,
          availableOwnerEarningsNaira: restored,
          error:
            transferData.message ||
            "Paystack rejected the test transfer. The reserved owner commission has been returned."
        });
      }

      if (!transferData.data?.transfer_code) {
        await updatePayoutStatus(
          base,
          headers,
          payoutUrl,
          "unknown"
        );

        return send(res, 202, {
          success: true,
          reference,
          status: "unknown",
          availableOwnerEarningsNaira: nextAvailable,
          message:
            "Paystack accepted the request but did not return a transfer code. The amount remains reserved; check status before retrying."
        });
      }

      const paystackStatus =
        String(transferData.data.status || "pending").toLowerCase();

      const payoutStatus =
        paystackStatus === "success" ? "success" : "pending";

      await updatePayoutStatus(
        base,
        headers,
        payoutUrl,
        payoutStatus,
        {
          transferCode: {
            stringValue: String(transferData.data.transfer_code)
          },
          paystackStatus: {
            stringValue: paystackStatus
          }
        }
      );

      return send(res, 200, {
        success: true,
        reference,
        status: payoutStatus,
        availableOwnerEarningsNaira: nextAvailable,
        message:
          payoutStatus === "success"
            ? "Paystack confirmed the test transfer."
            : "Test transfer request accepted by Paystack and is pending confirmation."
      });
    }

    // ======================================
    // ACTION 3: CHECK WITHDRAWAL STATUS
    // ======================================

    if (action === "status") {
      const reference = String(req.body?.reference || "");

      if (!/^JCPO_[A-F0-9]{32}$/.test(reference)) {
        return send(res, 400, {
          error: "Invalid withdrawal reference."
        });
      }

      const payoutUrl = docUrl(
        base,
        "wallets/" + OWNER_UID + "/withdrawals/" + reference
      );

      const payout = await readDoc(payoutUrl, headers);

      if (!payout) {
        return send(res, 404, {
          error: "Withdrawal record was not found."
        });
      }

      let status = fieldString(
