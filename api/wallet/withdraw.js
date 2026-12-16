
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";
const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";
const MAX_WITHDRAWAL_NAIRA = 5000000;
const TERMINAL = new Set(["success", "failed", "reversed", "refunded"]);

const OWNER = {
  kind: "owner",
  earningsField: "platformEarningsNaira",
  reservedField: "reservedPlatformEarningsNaira",
  minimum: 200,
  prefix: "JCPO_",
  responseField: "availableOwnerEarningsNaira",
  reason: "JC CONNECT owner platform commission"
};

const CREATOR = {
  kind: "creator",
  earningsField: "creatorEarningsNaira",
  reservedField: "reservedCreatorEarningsNaira",
  minimum: 10000,
  prefix: "JCCW_",
  responseField: "availableCreatorEarningsNaira",
  reason: "JC CONNECT creator gift earnings"
};

function send(res, status, data) {
  return res
    .status(status)
    .setHeader("Content-Type", "application/json")
    .json(data);
}

function docUrl(base, path) {
  return base + "/" + path.split("/").map(encodeURIComponent).join("/");
}

// Converts a Firestore REST URL into the resource name required by :commit.
function firestoreDocumentName(base, documentUrl) {
  const baseUrl = new URL(base);
  const targetUrl = new URL(documentUrl);

  const basePath = baseUrl.pathname.replace(/\/$/, "");
  const documentPath = targetUrl.pathname;

  if (
    targetUrl.origin !== baseUrl.origin ||
    !documentPath.startsWith(basePath + "/")
  ) {
    throw new Error("Invalid Firestore document path.");
  }

  const projectId = basePath.split("/")[3];

  if (!projectId) {
    throw new Error("Firebase project ID could not be determined.");
  }

  const relativePath = documentPath
    .slice(basePath.length + 1)
    .split("/")
    .map(segment => decodeURIComponent(segment))
    .join("/");

  return (
    "projects/" +
    projectId +
    "/databases/(default)/documents/" +
    relativePath
  );
}

function numberField(field) {
  if (!field) return 0;

  const value =
    field.integerValue ??
    field.doubleValue ??
    field.stringValue ??
    0;

  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function stringField(field) {
  return field?.stringValue || "";
}

function firestoreNumber(value) {
  return {
    doubleValue: Number((Math.round(value * 100) / 100).toFixed(2))
  };
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;

  if (!raw) {
    throw new Error("Firebase service account is missing.");
  }

  const account = JSON.parse(
    raw.trim().startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8")
  );

  if (
    !account.client_email ||
    !account.private_key ||
    !account.project_id
  ) {
    throw new Error("Firebase service account is incomplete.");
  }

  account.private_key = account.private_key.replace(/\\n/g, "\n");

  return account;
}

async function authenticate(idToken) {
  const key = process.env.FIREBASE_API_KEY;

  if (!key) {
    throw new Error("Firebase API key is missing.");
  }

  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
      encodeURIComponent(key),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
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
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function googleAccessToken(account) {
  const now = Math.floor(Date.now() / 1000);

  const unsigned =
    base64url(JSON.stringify({
      alg: "RS256",
      typ: "JWT"
    })) +
    "." +
    base64url(JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }));

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();

  const assertion =
    unsigned + "." + signer.sign(account.private_key, "base64url");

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
    throw new Error("Firebase server authorization failed.");
  }

  return data.access_token;
}

async function readDoc(url, headers) {
  const response = await fetch(url, { headers });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error("Wallet or withdrawal record could not be read.");
  }

  return response.json();
}

async function commitWrites(base, headers, writes) {
  const response = await fetch(base + ":commit", {
    method: "POST",
    headers,
    body: JSON.stringify({ writes })
  });

  if (!response.ok) {
    const detail = await response.text();

    const error = new Error(
      "Wallet transaction could not be committed."
    );

    error.detail = detail.slice(0, 350);
    throw error;
  }
}

function payoutReference(config, requestId) {
  return config.prefix + requestId.toUpperCase();
}

function referenceIsValid(config, reference) {
  return new RegExp(
    "^" + config.prefix + "[A-F0-9]{32}$"
  ).test(reference);
}

function walletAmounts(wallet, config) {
  return {
    available: numberField(
      wallet?.fields?.[config.earningsField]
    ),
    reserved: numberField(
      wallet?.fields?.[config.reservedField]
    )
  };
}

function responseBalance(config, available) {
  return {
    [config.responseField]: Math.round(available * 100) / 100
  };
}

async function resolveBank(secret, bankCode, accountNumber) {
  if (!/^\d{3,10}$/.test(bankCode)) {
    throw new Error("Select a valid Nigerian bank.");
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

  if (
    !response.ok ||
    !data.status ||
    !data.data?.account_name
  ) {
    throw new Error(
      data.message ||
      "Paystack could not verify this bank account."
    );
  }

  if (
    String(data.data.account_number || "") !== accountNumber
  ) {
    throw new Error(
      "The verified account number did not match."
    );
  }

  return {
    accountName: String(data.data.account_name),
    accountNumber,
    bankCode
  };
}

async function createRecipient(secret, verified) {
  const response = await fetch(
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

  const data = await response.json().catch(() => ({}));

  if (
    !response.ok ||
    !data.status ||
    !data.data?.recipient_code
  ) {
    throw new Error(
      data.message ||
      "Paystack could not register this bank account."
    );
  }

  return data.data.recipient_code;
}

async function updatePayout(
  base,
  headers,
  payoutUrl,
  status,
  extra = {}
) {
  const payout = await readDoc(payoutUrl, headers);

  if (!payout) {
    throw new Error("Withdrawal record was not found.");
  }

  const current = stringField(payout.fields?.status);

  if (TERMINAL.has(current)) {
    return current;
  }

  const fields = {
    status: { stringValue: status },
    updatedAt: {
      timestampValue: new Date().toISOString()
    },
    ...extra
  };

  await commitWrites(base, headers, [
    {
      update: {
        name: firestoreDocumentName(base, payoutUrl),
        fields
      },
      updateMask: {
        fieldPaths: Object.keys(fields)
      },
      currentDocument: {
        updateTime: payout.updateTime
      }
    }
  ]);

  return status;
}

async function settlePayout(
  base,
  headers,
  walletUrl,
  payoutUrl,
  config,
  finalStatus,
  extra = {}
) {
  const [wallet, payout] = await Promise.all([
    readDoc(walletUrl, headers),
    readDoc(payoutUrl, headers)
  ]);

  if (!wallet || !payout) {
    throw new Error("Wallet or withdrawal record is missing.");
  }

  if (stringField(payout.fields?.userUid) === "") {
    throw new Error("Withdrawal ownership could not be verified.");
  }

  const oldStatus = stringField(payout.fields?.status);
  const ownerUid = stringField(payout.fields?.userUid);

  if (ownerUid !== walletUrl.split("/").pop()) {
    throw new Error(
      "This withdrawal does not belong to the signed-in account."
    );
  }

  if (TERMINAL.has(oldStatus)) {
    const amounts = walletAmounts(wallet, config);

    return {
      status: oldStatus,
      available: amounts.available
    };
  }

  const amount = numberField(payout.fields?.amountNaira);
  const amounts = walletAmounts(wallet, config);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amounts.reserved + 0.001 < amount
  ) {
    throw new Error(
      "Reserved withdrawal balance does not match the payout."
    );
  }

  const returnFunds = [
    "failed",
    "reversed",
    "refunded"
  ].includes(finalStatus);

  const nextAvailable = Math.round(
    (
      amounts.available +
      (returnFunds ? amount : 0)
    ) * 100
  ) / 100;

  const nextReserved = Math.max(
    0,
    Math.round((amounts.reserved - amount) * 100) / 100
  );

  const now = new Date().toISOString();

  const walletFields = {
    [config.earningsField]: firestoreNumber(nextAvailable),
    [config.reservedField]: firestoreNumber(nextReserved),
    updatedAt: {
      timestampValue: now
    }
  };

  const payoutFields = {
    status: {
      stringValue: finalStatus
    },
    updatedAt: {
      timestampValue: now
    },
    settledAt: {
      timestampValue: now
    },
    ...extra
  };

  await commitWrites(base, headers, [
    {
      update: {
        name: firestoreDocumentName(base, walletUrl),
        fields: walletFields
      },
      updateMask: {
        fieldPaths: Object.keys(walletFields)
      },
      currentDocument: {
        updateTime: wallet.updateTime
      }
    },
    {
      update: {
        name: firestoreDocumentName(base, payoutUrl),
        fields: payoutFields
      },
      updateMask: {
        fieldPaths: Object.keys(payoutFields)
      },
      currentDocument: {
        updateTime: payout.updateTime
      }
    }
  ]);

  return {
    status: finalStatus,
    available: nextAvailable
  };
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";

  if (origin === APP_ORIGIN) {
    res.setHeader(
      "Access-Control-Allow-Origin",
      APP_ORIGIN
    );
    res.setHeader("Vary", "Origin");
  }

  res.setHeader(
    "Access-Control-Allow-Methods",
    "POST, OPTIONS"
  );

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      success: false,
      error: "Method not allowed"
    });
  }

  if (origin !== APP_ORIGIN) {
    return send(res, 403, {
      success: false,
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
        success: false,
        error: "Please sign in first."
      });
    }

    const uid = await authenticate(idToken);
    const config = uid === OWNER_UID ? OWNER : CREATOR;
    const secret = process.env.PAYSTACK_SECRET_KEY || "";
    const action = String(req.body?.action || "");

    if (!secret) {
      return send(res, 503, {
        success: false,
        error: "Paystack secret key is missing."
      });
    }

    // Load Nigerian banks from Paystack.
    if (action === "banks") {
      const banks = [];

      for (let page = 1; page <= 20; page++) {
        const url = new URL("https://api.paystack.co/bank");

        url.searchParams.set("country", "nigeria");
        url.searchParams.set("currency", "NGN");
        url.searchParams.set("perPage", "100");
        url.searchParams.set("page", String(page));

        const response = await fetch(url.toString(), {
          headers: {
            Authorization: "Bearer " + secret
          }
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.status) {
          return send(res, 502, {
            success: false,
            error: data.message || "Could not load Nigerian banks."
          });
        }

        const batch = Array.isArray(data.data)
          ? data.data
          : [];

        banks.push(
          ...batch
            .filter(
              bank =>
                bank.code &&
                bank.name &&
                bank.active !== false
            )
            .map(bank => ({
              name: String(bank.name),
              code: String(bank.code)
            }))
        );

        if (batch.length < 100) {
          break;
        }
      }

      return send(res, 200, {
        success: true,
        banks
      });
    }

    if (!secret.startsWith("sk_live_")) {
      return send(res, 503, {
        success: false,
        error: "Live withdrawals require the Paystack Live Secret Key."
      });
    }

    const bankCode = String(req.body?.bankCode || "");
    const accountNumber = String(
      req.body?.accountNumber || ""
    ).trim();

    const account = getServiceAccount();

    const projectId =
      process.env.FIREBASE_PROJECT_ID ||
      account.project_id;

    if (
      !projectId ||
      account.project_id !== projectId
    ) {
      throw new Error(
        "Firebase project configuration mismatch."
      );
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
      "wallets/" + uid
    );

    // Verify a Nigerian bank account.
    if (action === "resolve") {
      const verified = await resolveBank(
        secret,
        bankCode,
        accountNumber
      );

      return send(res, 200, {
        success: true,
        ...verified
      });
    }

    // Create and initiate a withdrawal.
    if (action === "request") {
      const amountNaira = Number(
        req.body?.amountNaira
      );

      const requestId = String(
        req.body?.requestId || ""
      );

      if (
        !Number.isSafeInteger(amountNaira) ||
        amountNaira < config.minimum ||
        amountNaira > MAX_WITHDRAWAL_NAIRA
      ) {
        return send(res, 400, {
          success: false,
          error:
            `Enter a whole-naira amount from ₦${config.minimum.toLocaleString("en-NG")} to ₦${MAX_WITHDRAWAL_NAIRA.toLocaleString("en-NG")}.`
        });
      }

      if (!/^[a-f0-9]{32}$/i.test(requestId)) {
        return send(res, 400, {
          success: false,
          error: "Invalid withdrawal request. Please try again."
        });
      }

      const reference = payoutReference(
        config,
        requestId
      );

      const payoutUrl = docUrl(
        base,
        "wallets/" + uid + "/withdrawals/" + reference
      );

      const previous = await readDoc(
        payoutUrl,
        headers
      );

      if (previous) {
        if (
          stringField(previous.fields?.userUid) !== uid
        ) {
          return send(res, 403, {
            success: false,
            error: "Withdrawal ownership check failed."
          });
        }

        const wallet = await readDoc(
          walletUrl,
          headers
        );

        return send(res, 200, {
          success: true,
          alreadySubmitted: true,
          reference,
          status: stringField(previous.fields?.status),
          ...responseBalance(
            config,
            walletAmounts(wallet, config).available
          ),
          message:
            "This withdrawal request already exists. Check its status; do not submit it again."
        });
      }

      const verified = await resolveBank(
        secret,
        bankCode,
        accountNumber
      );

      const recipientCode = await createRecipient(
        secret,
        verified
      );

      const wallet = await readDoc(
        walletUrl,
        headers
      );

      if (!wallet) {
        return send(res, 409, {
          success: false,
          error: "Your JC CONNECT wallet was not found."
        });
      }

      const amounts = walletAmounts(
        wallet,
        config
      );

      if (
        config.kind === "creator" &&
        amounts.available <= 0
      ) {
        return send(res, 403, {
          success: false,
          error:
            "Creator withdrawals are available only from confirmed livestream gift earnings."
        });
      }

      if (
        !Number.isFinite(amounts.available) ||
        !Number.isFinite(amounts.reserved) ||
        amounts.available < amountNaira
      ) {
        return send(res, 400, {
          success: false,
          error: "Insufficient available wallet earnings."
        });
      }

      const nextAvailable = Math.round(
        (amounts.available - amountNaira) * 100
      ) / 100;

      const nextReserved = Math.round(
        (amounts.reserved + amountNaira) * 100
      ) / 100;

      const now = new Date().toISOString();

      const walletFields = {
        [config.earningsField]: firestoreNumber(
          nextAvailable
        ),
        [config.reservedField]: firestoreNumber(
          nextReserved
        ),
        updatedAt: {
          timestampValue: now
        }
      };

      const payoutFields = {
        reference: {
          stringValue: reference
        },
        userUid: {
          stringValue: uid
        },
        accountType: {
          stringValue: config.kind
        },
        amountNaira: {
          integerValue: String(amountNaira)
        },
        amountKobo: {
          integerValue: String(amountNaira * 100)
        },
        currency: {
          stringValue: "NGN"
        },
        status: {
          stringValue: "initiating"
        },
        bankCode: {
          stringValue: verified.bankCode
        },
        accountName: {
          stringValue: verified.accountName
        },
        accountLast4: {
          stringValue: verified.accountNumber.slice(-4)
        },
        recipientCode: {
          stringValue: recipientCode
        },
        mode: {
          stringValue: "live"
        },
        createdAt: {
          timestampValue: now
        },
        updatedAt: {
          timestampValue: now
        }
      };

      try {
        await commitWrites(base, headers, [
          {
            update: {
              name: firestoreDocumentName(
                base,
                walletUrl
              ),
              fields: walletFields
            },
            updateMask: {
              fieldPaths: Object.keys(walletFields)
            },
            currentDocument: {
              updateTime: wallet.updateTime
            }
          },
          {
            update: {
              name: firestoreDocumentName(
                base,
                payoutUrl
              ),
              fields: payoutFields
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

        if (
          duplicate &&
          stringField(duplicate.fields?.userUid) === uid
        ) {
          const latestWallet = await readDoc(
            walletUrl,
            headers
          );

          return send(res, 200, {
            success: true,
            alreadySubmitted: true,
            reference,
            status: stringField(duplicate.fields?.status),
            ...responseBalance(
              config,
              walletAmounts(latestWallet, config).available
            ),
            message:
              "This request was already recorded. Check its status before taking any further action."
          });
        }

        throw error;
      }

      // Only initiate the Paystack transfer after the
      // Firestore reservation and withdrawal record commit.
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
              recipient: recipientCode,
              reason: config.reason,
              reference
            })
          }
        );

        transferData = await transferResponse
          .json()
          .catch(() => ({}));
      } catch (error) {
        await updatePayout(
          base,
          headers,
          payoutUrl,
          "unknown"
        ).catch(() => {});

        return send(res, 202, {
          success: true,
          reference,
          status: "unknown",
          ...responseBalance(config, nextAvailable),
          message:
            "Paystack's response was interrupted. Your amount remains reserved. Check this reference before attempting another withdrawal."
        });
      }

      if (
        !transferResponse.ok ||
        !transferData.status ||
        !transferData.data
      ) {
        await updatePayout(
          base,
          headers,
          payoutUrl,
          "unknown",
          {
            paystackMessage: {
              stringValue: String(
                transferData.message ||
                "Transfer result requires verification."
              ).slice(0, 250)
            }
          }
        ).catch(() => {});

        return send(res, 202, {
          success: true,
          reference,
          status: "unknown",
          ...responseBalance(config, nextAvailable),
          message:
            "Paystack did not confirm the result. Your amount remains reserved; check withdrawal status before trying again."
        });
      }

      const paystackStatus = String(
        transferData.data.status || "pending"
      ).toLowerCase();

      const extra = {
        paystackStatus: {
          stringValue: paystackStatus
        }
      };

      if (transferData.data.transfer_code) {
        extra.transferCode = {
          stringValue: String(
            transferData.data.transfer_code
          )
        };
      }

      if (TERMINAL.has(paystackStatus)) {
        const settled = await settlePayout(
          base,
          headers,
          walletUrl,
          payoutUrl,
          config,
          paystackStatus,
          extra
        );

        return send(res, 200, {
          success: settled.status === "success",
          reference,
          status: settled.status,
          ...responseBalance(config, settled.available),
          message:
            settled.status === "success"
              ? "Paystack confirmed the transfer as successful."
              : "Paystack reported a failed, reversed, or refunded transfer. Reserved earnings were returned."
        });
      }

      await updatePayout(
        base,
        headers,
        payoutUrl,
        "pending",
        extra
      );

      return send(res, 200, {
        success: true,
        reference,
        status: "pending",
        ...responseBalance(config, nextAvailable),
        message:
          "Your live withdrawal request was accepted and is awaiting Paystack confirmation."
      });
    }

    // Check the status of an existing withdrawal.
    if (action === "status") {
      const reference = String(
        req.body?.reference || ""
      );

      if (!referenceIsValid(config, reference)) {
        return send(res, 400, {
          success: false,
          error: "Invalid withdrawal reference."
        });
      }

      const payoutUrl = docUrl(
        base,
        "wallets/" + uid + "/withdrawals/" + reference
      );

      const payout = await readDoc(
        payoutUrl,
        headers
      );

      if (
        !payout ||
        stringField(payout.fields?.userUid) !== uid
      ) {
        return send(res, 404, {
          success: false,
          error: "Withdrawal record was not found."
        });
      }

      const oldStatus = stringField(
        payout.fields?.status
      );

      const wallet = await readDoc(
        walletUrl,
        headers
      );

      const available = walletAmounts(
        wallet,
        config
      ).available;

      if (TERMINAL.has(oldStatus)) {
        return send(res, 200, {
          success: oldStatus === "success",
          reference,
          status: oldStatus,
          ...responseBalance(config, available),
          message:
            "This withdrawal has already been settled."
        });
      }

      const verifyResponse = await fetch(
        "https://api.paystack.co/transfer/verify/" +
          encodeURIComponent(reference),
        {
          headers: {
            Authorization: "Bearer " + secret
          }
        }
      );

      const verifyData = await verifyResponse
        .json()
        .catch(() => ({}));

      if (
        !verifyResponse.ok ||
        !verifyData.status ||
        !verifyData.data
      ) {
        return send(res, 200, {
          success: true,
          reference,
          status: oldStatus || "unknown",
          ...responseBalance(config, available),
          message:
            "Paystack has not supplied a final status. The amount remains reserved; check again later."
        });
      }

      const paystackStatus = String(
        verifyData.data.status || "pending"
      ).toLowerCase();

      const extra = {
        paystackStatus: {
          stringValue: paystackStatus
        }
      };

      if (verifyData.data.transfer_code) {
        extra.transferCode = {
          stringValue: String(
            verifyData.data.transfer_code
          )
        };
      }

      if (TERMINAL.has(paystackStatus)) {
        const settled = await settlePayout(
          base,
          headers,
          walletUrl,
          payoutUrl,
          config,
          paystackStatus,
          extra
        );

        return send(res, 200, {
          success: settled.status === "success",
          reference,
          status: settled.status,
          ...responseBalance(config, settled.available),
          message:
            settled.status === "success"
              ? "Paystack confirmed the transfer as successful."
              : "Paystack confirmed a failed, reversed, or refunded transfer. Reserved earnings were returned."
        });
      }

      await updatePayout(
        base,
        headers,
        payoutUrl,
        "pending",
        extra
      );

      return send(res, 200, {
        success: true,
        reference,
        status: "pending",
        ...responseBalance(config, available),
        message:
          "The transfer is still pending. Its amount remains reserved."
      });
    }

    return send(res, 400, {
      success: false,
      error: "Unsupported withdrawal action."
    });
  } catch (error) {
    console.error(
      "JC wallet withdrawal error:",
      error.message,
      error.detail || ""
    );

    return send(res, 500, {
      success: false,
      error:
        error.message ||
        "Withdrawal service error."
    });
  }
};
