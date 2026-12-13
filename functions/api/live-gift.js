import {
  json, preflight, originAllowed, getBearer, authenticate, bodyJson,
  googleAccessToken, firestoreBase, docUrl, firestoreHeaders,
  readDoc, num, str, integer, timestamp
} from "./wallet/_shared.js";

const PLATFORM_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";
const GIFT_CATALOG = {"Rose":{"coins":10,"emoji":"🌹"},"Love Letter":{"coins":15,"emoji":"💌"},"Candy":{"coins":20,"emoji":"🍬"},"Coffee":{"coins":25,"emoji":"☕"},"Heart":{"coins":30,"emoji":"❤️"},"Fire":{"coins":40,"emoji":"🔥"},"Star":{"coins":50,"emoji":"⭐"},"Butterfly":{"coins":60,"emoji":"🦋"},"Ice Cream":{"coins":80,"emoji":"🍦"},"Teddy Bear":{"coins":100,"emoji":"🧸"},"Flower Bouquet":{"coins":150,"emoji":"💐"},"Perfume":{"coins":200,"emoji":"🌸"},"Sunglasses":{"coins":250,"emoji":"😎"},"Guitar":{"coins":300,"emoji":"🎸"},"Cake":{"coins":400,"emoji":"🎂"},"Crown":{"coins":500,"emoji":"👑"},"Handbag":{"coins":600,"emoji":"👜"},"Watch":{"coins":750,"emoji":"⌚"},"Diamond Ring":{"coins":900,"emoji":"💍"},"Diamond":{"coins":1000,"emoji":"💎"},"Sports Car":{"coins":1500,"emoji":"🏎️"},"Rocket":{"coins":2000,"emoji":"🚀"},"Private Jet":{"coins":3000,"emoji":"✈️"},"Castle":{"coins":4000,"emoji":"🏰"},"Lion":{"coins":5000,"emoji":"🦁"},"Golden Crown":{"coins":6000,"emoji":"👑"},"Yacht":{"coins":7500,"emoji":"🛥️"},"Mansion":{"coins":8000,"emoji":"🏠"},"Superstar":{"coins":9000,"emoji":"🌟"},"Universe":{"coins":10000,"emoji":"🌌"},"Jollof Rice":{"coins":120,"emoji":"🍚"},"Suya":{"coins":180,"emoji":"🍢"},"Owambe":{"coins":2500,"emoji":"🎉"},"Aza Man":{"coins":500,"emoji":"🏦"},"Drop Aza":{"coins":1000,"emoji":"💳"},"Area Money":{"coins":3000,"emoji":"💸"},"Area Father":{"coins":5000,"emoji":"👑"},"Aza Don Land":{"coins":5000,"emoji":"✅"},"Odogwu Money":{"coins":10000,"emoji":"🦁"},"Big Boy Money":{"coins":15000,"emoji":"💵"},"Ashalugo Money":{"coins":20000,"emoji":"💰"},"Odogwu Spray":{"coins":50000,"emoji":"🤑"},"Kiss":{"coins":12,"emoji":"😘"},"High Five":{"coins":18,"emoji":"🙌"},"Donut":{"coins":35,"emoji":"🍩"},"Pizza":{"coins":45,"emoji":"🍕"},"Music Note":{"coins":70,"emoji":"🎵"},"Headphones":{"coins":350,"emoji":"🎧"},"Sneakers":{"coins":450,"emoji":"👟"},"Necklace":{"coins":650,"emoji":"📿"},"Camera":{"coins":800,"emoji":"📸"},"Trophy":{"coins":950,"emoji":"🏆"},"Motorcycle":{"coins":2500,"emoji":"🏍️"},"Helicopter":{"coins":3500,"emoji":"🚁"},"Dragon":{"coins":6500,"emoji":"🐉"},"Palace":{"coins":8500,"emoji":"🏯"},"Galaxy":{"coins":12000,"emoji":"🌠"},"Moi Moi":{"coins":80,"emoji":"🫘"},"Akara":{"coins":90,"emoji":"🧆"},"Egusi Soup":{"coins":140,"emoji":"🥣"},"Pepper Soup":{"coins":220,"emoji":"🍲"},"Pounded Yam":{"coins":300,"emoji":"🥘"},"Zobo":{"coins":60,"emoji":"🧃"},"Omo Naija":{"coins":1500,"emoji":"🇳🇬"},"Lagos Big Boy":{"coins":2500,"emoji":"🌆"},"E Choke":{"coins":3500,"emoji":"😮"},"Odogwu Entry":{"coins":7500,"emoji":"🦁"},"Naija Royalty":{"coins":12000,"emoji":"👑"},"Abeg Naira":{"coins":18000,"emoji":"💴"},"Naija Billionaire":{"coins":50000,"emoji":"💰"}};

function fieldsOf(doc) { return doc?.fields || {}; }
function docName(base, path) { return docUrl(base, path); }
function walletSeed(uid, now) {
  return {
    coinBalance: integer(0), creatorEarningsNaira: integer(0),
    advertisingBalanceNaira: integer(0), platformEarningsNaira: integer(0),
    country: str(""), currency: str(""), createdAt: timestamp(now), updatedAt: timestamp(now)
  };
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!originAllowed(request)) return json(request, { error: "Origin not allowed" }, 403);

  try {
    const bearer = getBearer(request);
    if (!bearer) return json(request, { error: "Sign in to send a gift." }, 401);
    const user = await authenticate(bearer, env);
    const body = await bodyJson(request);
    const sessionId = String(body.sessionId || "").trim();
    const giftName = String(body.giftName || "").trim();
    const idempotencyKey = String(body.idempotencyKey || "").trim();
    const gift = GIFT_CATALOG[giftName];

    if (!/^jc-live-[a-zA-Z0-9_-]{1,100}$/.test(sessionId))
      return json(request, { error: "Invalid LIVE session." }, 400);
    if (!gift) return json(request, { error: "This gift is not in the approved JC gift catalogue." }, 400);
    if (!/^[a-zA-Z0-9_-]{20,80}$/.test(idempotencyKey))
      return json(request, { error: "Gift request key is invalid. Please try again." }, 400);

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);
    const sessionPath = `liveSessions/${sessionId}`;
    const sessionUrl = docName(base, sessionPath);
    const session = await readDoc(sessionUrl, headers);
    if (!session) return json(request, { error: "This livestream no longer exists." }, 404);
    const sessionFields = fieldsOf(session);
    const hostId = sessionFields.hostId?.stringValue || "";
    const status = sessionFields.status?.stringValue || "";
    if (status !== "live") return json(request, { error: "Gifts can only be sent while the creator is LIVE." }, 409);
    if (!hostId || hostId === user.uid) return json(request, { error: "You cannot send a gift to your own livestream." }, 400);

    const rootLedgerUrl = docName(base, `giftTransactions/${idempotencyKey}`);
    const existing = await readDoc(rootLedgerUrl, headers);
    if (existing) {
      const previous = fieldsOf(existing);
      if (previous.senderUid?.stringValue !== user.uid || previous.sessionId?.stringValue !== sessionId)
        return json(request, { error: "Gift request key has already been used." }, 409);
      const senderWalletAgain = await readDoc(docName(base, `wallets/${user.uid}`), headers);
      return json(request, { success: true, alreadyProcessed: true, coinBalance: num(fieldsOf(senderWalletAgain).coinBalance), message: "This gift was already processed." });
    }

    const walletUids = [...new Set([user.uid, hostId, PLATFORM_UID])];
    const walletDocs = {};
    for (const uid of walletUids) {
      const url = docName(base, `wallets/${uid}`);
      walletDocs[uid] = await readDoc(url, headers);
    }
    const senderDoc = walletDocs[user.uid];
    if (!senderDoc) return json(request, { error: "Your JC wallet is not ready yet. Open Wallet and try again." }, 409);
    const senderFields = fieldsOf(senderDoc);
    const currentCoins = num(senderFields.coinBalance);
    if (!Number.isSafeInteger(currentCoins) || currentCoins < 0)
      return json(request, { error: "Your wallet balance is invalid. Contact support." }, 409);
    if (currentCoins < gift.coins)
      return json(request, { error: `Not enough JC Coins. You need ${gift.coins.toLocaleString()} coins.` }, 402);

    const giftValueNaira = gift.coins * 15;
    const creatorShareNaira = Math.round(giftValueNaira * 0.70);
    const platformShareNaira = giftValueNaira - creatorShareNaira;
    const now = new Date().toISOString();
    const newBalance = currentCoins - gift.coins;
    const senderName = user.name || "JC Member";
    const creatorName = sessionFields.hostName?.stringValue || sessionFields.displayName?.stringValue || "JC Creator";

    // Combine deltas by wallet UID so the same document is written only once.
    const deltas = new Map();
    const addDelta = (uid, key, amount) => {
      if (!deltas.has(uid)) deltas.set(uid, {});
      deltas.get(uid)[key] = (deltas.get(uid)[key] || 0) + amount;
    };
    addDelta(user.uid, "coinBalance", -gift.coins);
    addDelta(hostId, "creatorEarningsNaira", creatorShareNaira);
    addDelta(PLATFORM_UID, "platformEarningsNaira", platformShareNaira);

    const writes = [{
      update: { name: sessionUrl, fields: { status: str("live") } },
      updateMask: { fieldPaths: ["status"] },
      currentDocument: { updateTime: session.updateTime }
    }];
    for (const [uid, delta] of deltas.entries()) {
      const walletUrl = docName(base, `wallets/${uid}`);
      const existingWallet = walletDocs[uid];
      const oldFields = fieldsOf(existingWallet);
      const nextFields = {};
      for (const [key, amount] of Object.entries(delta)) {
        const oldValue = num(oldFields[key]);
        const nextValue = oldValue + amount;
        if (!Number.isSafeInteger(nextValue) || nextValue < 0)
          return json(request, { error: "A wallet balance could not be validated." }, 409);
        nextFields[key] = integer(nextValue);
      }
      nextFields.updatedAt = timestamp(now);
      const update = { update: { name: walletUrl, fields: existingWallet ? nextFields : { ...walletSeed(uid, now), ...nextFields } } };
      if (existingWallet) update.currentDocument = { updateTime: existingWallet.updateTime };
      else update.currentDocument = { exists: false };
      update.updateMask = { fieldPaths: Object.keys(nextFields) };
      if (!existingWallet) update.updateMask.fieldPaths = Object.keys({ ...walletSeed(uid, now), ...nextFields });
      writes.push(update);
    }

    const senderTxnUrl = docName(base, `wallets/${user.uid}/transactions/${idempotencyKey}-sent`);
    const creatorTxnUrl = docName(base, `wallets/${hostId}/transactions/${idempotencyKey}-creator`);
    const platformTxnUrl = docName(base, `wallets/${PLATFORM_UID}/transactions/${idempotencyKey}-platform`);
    const eventUrl = docName(base, `${sessionPath}/gifts/${idempotencyKey}`);
    const transactionFields = {
      giftName: str(giftName), emoji: str(gift.emoji), coinAmount: integer(gift.coins),
      totalValueNaira: integer(giftValueNaira), senderUid: str(user.uid), senderName: str(senderName),
      creatorUid: str(hostId), creatorName: str(creatorName), sessionId: str(sessionId),
      creatorShareNaira: integer(creatorShareNaira), platformShareNaira: integer(platformShareNaira),
      status: str("success"), createdAt: timestamp(now)
    };
    const senderTxnFields = { ...transactionFields, type: str("gift_sent"), amountNaira: integer(giftValueNaira) };
    const creatorTxnFields = { ...transactionFields, type: str("gift_received"), amountNaira: integer(creatorShareNaira) };
    const platformTxnFields = { ...transactionFields, type: str("platform_gift_share"), amountNaira: integer(platformShareNaira) };
    for (const [name, fields] of [[senderTxnUrl, senderTxnFields], [creatorTxnUrl, creatorTxnFields], [platformTxnUrl, platformTxnFields], [rootLedgerUrl, transactionFields], [eventUrl, transactionFields]]) {
      writes.push({ update: { name, fields }, currentDocument: { exists: false } });
    }

    const commit = await fetch(base + ":commit", {
      method: "POST", headers,
      body: JSON.stringify({ writes })
    });
    if (!commit.ok) {
      const detail = await commit.text();
      const duplicate = await readDoc(rootLedgerUrl, headers).catch(() => null);
      if (duplicate) {
        const walletAgain = await readDoc(docName(base, `wallets/${user.uid}`), headers);
        return json(request, { success: true, alreadyProcessed: true, coinBalance: num(fieldsOf(walletAgain).coinBalance), message: "This gift was already processed." });
      }
      console.error("JC LIVE gift Firestore commit failed", commit.status, detail.slice(0, 500));
      return json(request, { error: "Gift transfer was not completed. Your coins were not deducted. Please try again." }, 409);
    }

    return json(request, {
      success: true, giftName, emoji: gift.emoji, coinCost: gift.coins,
      coinBalance: newBalance, creatorShareNaira, platformShareNaira,
      message: "Gift sent successfully."
    });
  } catch (error) {
    console.error("JC LIVE gift error", error?.message || error);
    return json(request, { error: error?.message || "Gift could not be processed. Please try again." }, 500);
  }
}
