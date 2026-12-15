
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";
const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";
const COIN_NAIRA = 15;
const CREATOR_SHARE = 0.70;

const GIFTS = {
  "Rose": ["🌹", 5],
  "Heart": ["❤️", 10],
  "Coffee": ["☕", 15],
  "Chocolate": ["🍫", 20],
  "Love Letter": ["💌", 25],
  "Teddy Bear": ["🧸", 30],
  "Bouquet": ["💐", 40],
  "Crown": ["👑", 50],
  "Diamond": ["💎", 100],

  "Star": ["⭐", 105],
  "Confetti": ["🎉", 110],
  "Balloon": ["🎈", 150],
  "Cake": ["🎂", 160],
  "Fireworks": ["🎆", 115],
  "Trophy": ["🏆", 120],
  "Medal": ["🏅", 180],
  "Champagne Pop": ["🍾", 125],

  "Music Note": ["🎵", 165],
  "Headphones": ["🎧", 155],
  "Microphone": ["🎤", 185],
  "Guitar": ["🎸", 230],
  "Drum": ["🥁", 335],
  "DJ Set": ["🎛️", 340],
  "Disco Ball": ["🪩", 450],

  "Coffee Cup": ["🥤", 190],
  "Pizza": ["🍕", 140],
  "Burger": ["🍔", 170],
  "Ice Cream": ["🍦", 220],
  "Pizza Box": ["🍱", 215],
  "Sneaker": ["👟", 355],
  "Camera": ["📸", 1275],
  "Pocket": ["👝", 1260],

  "Sport Car": ["🏎️", 1500],
  "Yacht": ["🛥️", 1555],
  "Private": ["✈️", 1605],
  "Castle": ["🏰", 1580],
  "Planet": ["🪐", 1620],
  "Lion": ["🦁", 1700],
  "Phoenix": ["🔥", 1900],
  "Universe": ["🌌", 5000],
  "Galaxy": ["🌠", 3000],
  "Legend": ["🐉", 4000],

  "Naija Love Bird": ["🕊️", 1715],
  "Ankara Love Set": ["👗", 1350],
  "Aso Ebi Couple": ["🧵", 1345],
  "Royal Gele": ["👑", 1375],
  "Agbada Gentleman": ["🤵", 1415],
  "Coral Bead Love": ["📿", 1525],
  "Promise Ring": ["💍", 1875],
  "Forever Ring": ["💎", 1890],
  "Love Letter from Naija": ["💌", 360],
  "My Owambe Date": ["🎊", 535],
  "Wedding Bell": ["🔔", 420],
  "Bridal Bouquet": ["💐", 755],
  "Suya Date Night": ["🍢", 305],
  "Jollof for Two": ["🍛", 365],
  "Puff Puff Sweetheart": ["🍩", 130],
  "Zobo Sweetheart": ["🧃", 175],
  "Palm Wine Toast": ["🥂", 405],
  "Malt for My Love": ["🥤", 255],
  "Highlife Serenade": ["🎷", 555],
  "Talking Drum Romance": ["🪘", 1610],
  "Lagos Sunset Date": ["🌇", 1850],
  "Beachside Romance": ["🏖️", 2900],
  "Matching Outfit": ["👕", 1705],
  "My Person": ["🫶", 1445],
  "Omo Mi Treasure": ["❤️", 1505],
  "Sweet Wahala": ["😘", 2400],
  "Naija Royal Couple": ["👑", 1560],
  "Our Love Story": ["💞", 2000]
};
function send(res, status, data) {
  return res.status(status)
    .setHeader("Content-Type", "application/json")
    .json(data);
}

function value(f) {
  if (!f) return null;
  if (f.stringValue !== undefined) return f.stringValue;
  if (f.integerValue !== undefined) return Number(f.integerValue);
  if (f.doubleValue !== undefined) return Number(f.doubleValue);
  if (f.timestampValue !== undefined) return f.timestampValue;
  return null;
}

function num(f) {
  const n = Number(value(f) || 0);
  return Number.isFinite(n) ? n : 0;
}

function str(v) { return { stringValue: String(v ?? "") }; }
function integer(v) { return { integerValue: String(v) }; }
function decimal(v) { return { doubleValue: Number(v) }; }
function timestamp(v) { return { timestampValue: v }; }

function coinValue(v) {
  return Number.isInteger(v) ? integer(v) : decimal(v);
}

function docUrl(base, path) {
  return base + "/" + path.split("/").map(encodeURIComponent).join("/");
}

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Firebase service account is missing.");
  const account = JSON.parse(
    raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")
  );
  if (!account.client_email || !account.private_key || !account.project_id) {
    throw new Error("Firebase service account is incomplete.");
  }
  account.private_key = account.private_key.replace(/\\n/g, "\n");
  return account;
}

async function authenticate(token) {
  const key = process.env.FIREBASE_API_KEY;
  if (!key) throw new Error("Firebase API key is missing.");
  const r = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(key),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token })
    }
  );
  const d = await r.json().catch(() => ({}));
  const u = d.users?.[0];
  if (!r.ok || !u?.localId) throw new Error("Please sign in to JC CONNECT again.");
  return { uid: u.localId, name: u.displayName || "JC CONNECT member" };
}

async function accessToken(account) {
  const b64 = x => Buffer.from(x).toString("base64")
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    b64(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." +
    b64(JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }));
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const assertion = unsigned + "." + signer.sign(account.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("Firebase server authorization failed.");
  return d.access_token;
}

async function readDoc(url, headers) {
  const r = await fetch(url, { headers });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("Wallet record could not be read.");
  return r.json();
}

async function findCreator(base, headers, handle) {
  const r = await fetch(base + ":runQuery", {
    method: "POST",
    headers,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "User" }]
      }
    })
  });

  const rows = await r.json().catch(() => []);
  if (!r.ok) throw new Error("Member lookup failed.");

  const normalize = v => String(v || "").trim().replace(/^@/, "").toLowerCase();
const wanted = normalize(handle);

      const docs = (Array.isArray(rows) ? rows : [])
    .filter(x => x.document)
    .map(x => x.document)
    .filter(d =>
      normalize(value(d.fields?.handle)) === wanted ||
      normalize(value(d.fields?.displayName)) === wanted ||
      normalize(value(d.fields?.firstName)) === wanted
    );
  if (!docs.length) {
    throw new Error("No JC CONNECT account was found for " + handle + ".");
  }

  if (docs.length > 1) {
    throw new Error("That username is not unique. Please contact support.");
  }

  const d = docs[0];

  return {
    uid: d.name.split("/").pop(),
    name: value(d.fields?.displayName) || "JC Creator",
    handle: value(d.fields?.handle) || handle
  };
}

async function history(base, headers, uid) {
  const r = await fetch(docUrl(base, "wallets/" + uid + "/receivedGifts") + "?pageSize=50", { headers });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error("Creator gift history could not be loaded.");
  const d = await r.json().catch(() => ({}));
  return (d.documents || []).map(x => ({
    giftName: value(x.fields?.giftName) || "Gift",
    emoji: value(x.fields?.emoji) || "🎁",
    coins: num(x.fields?.coins),
    creatorShareNaira: num(x.fields?.creatorShareNaira),
    senderName: value(x.fields?.senderName) || "JC CONNECT member",
    createdAt: value(x.fields?.createdAt)
  })).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (origin === APP_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return send(res, 405, { success: false, error: "Method not allowed." });
  if (origin !== APP_ORIGIN) return send(res, 403, { success: false, error: "Origin not allowed." });

  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return send(res, 401, { success: false, error: "Please sign in first." });

    const user = await authenticate(token);
    const account = serviceAccount();
    const projectId = process.env.FIREBASE_PROJECT_ID || account.project_id;
    if (projectId !== account.project_id) throw new Error("Firebase project configuration mismatch.");

    const tokenGoogle = await accessToken(account);
    const base = "https://firestore.googleapis.com/v1/projects/" +
      encodeURIComponent(projectId) + "/databases/(default)/documents";
    const headers = {
      Authorization: "Bearer " + tokenGoogle,
      "Content-Type": "application/json"
    };
    const action = String(req.body?.action || "send");

    if (action === "history") {
      return send(res, 200, { success: true, gifts: await history(base, headers, user.uid) });
    }
    if (action !== "send") {
      return send(res, 400, { success: false, error: "Unknown gift action." });
    }

    const giftName = String(req.body?.giftName || "");
    const gift = GIFTS[giftName];
    const handle = String(req.body?.recipientHandle || "").trim();
    if (!gift) return send(res, 400, { success: false, error: "That gift is not in the approved catalogue." });
    if (!/^@[a-zA-Z0-9_]{3,30}$/.test(handle)) {
      return send(res, 400, { success: false, error: "Enter a valid creator username." });
    }

    const creator = await findCreator(base, headers, handle);
    if (creator.uid === user.uid) {
      return send(res, 400, { success: false, error: "You cannot send a gift to your own account." });
    }

    const senderUrl = docUrl(base, "wallets/" + user.uid);
    const creatorUrl = docUrl(base, "wallets/" + creator.uid);
    const ownerUrl = docUrl(base, "wallets/" + OWNER_UID);
    const [senderWallet, creatorWallet] = await Promise.all([
      readDoc(senderUrl, headers),
      readDoc(creatorUrl, headers)
    ]);

    if (!senderWallet) {
      return send(res, 409, { success: false, error: "Your wallet is not initialized. Reopen JC WALLET and try again." });
    }
    if (!creatorWallet) {
      return send(res, 409, { success: false, error: "This creator has not initialized JC WALLET. No coins were deducted." });
    }

    let ownerWallet;
    if (user.uid === OWNER_UID) ownerWallet = senderWallet;
    else if (creator.uid === OWNER_UID) ownerWallet = creatorWallet;
    else ownerWallet = await readDoc(ownerUrl, headers);

    if (!ownerWallet) {
      return send(res, 409, { success: false, error: "JC CONNECT owner wallet is not initialized. No coins were deducted." });
    }

    const requestId = String(req.body?.requestId || "");
    if (!/^[a-f0-9]{32}$/i.test(requestId)) {
      return send(res, 400, { success: false, error: "Invalid gift request. Please try again." });
    }

    const id = "JCG_" + requestId;
    const sentUrl = docUrl(base, "wallets/" + user.uid + "/sentGifts/" + id);
    const previous = await readDoc(sentUrl, headers);

    if (previous) {
      const old = previous.fields || {};
      if (value(old.senderUid) !== user.uid || value(old.recipientUid) !== creator.uid || value(old.giftName) !== giftName) {
        return send(res, 409, { success: false, error: "This gift request ID has already been used." });
      }
      const latestSender = await readDoc(senderUrl, headers);
      return send(res, 200, {
        success: true,
        alreadySent: true,
        giftId: id,
        giftName,
        emoji: gift[0],
        coins: gift[1],
        recipientHandle: creator.handle,
        recipientName: creator.name,
        coinBalance: num(latestSender?.fields?.coinBalance),
        creatorShareNaira: num(old.creatorShareNaira),
        platformShareNaira: num(old.platformShareNaira),
        message: "This gift was already delivered."
      });
    }

    const coins = gift[1];
    const balance = num(senderWallet.fields?.coinBalance);

    if (!Number.isFinite(balance) || balance < 0 || balance < coins) {
      return send(res, 400, {
        success: false,
        error: "Insufficient JC Coins. No coins were deducted."
      });
    }

    const gross = coins * COIN_NAIRA;
    const creatorShare = Math.round(gross * CREATOR_SHARE * 100) / 100;
    const platformShare = Math.round((gross - creatorShare) * 100) / 100;
    const creatorEarnings = Math.round((num(creatorWallet.fields?.creatorEarningsNaira) + creatorShare) * 100) / 100;
    const ownerEarnings = Math.round((num(ownerWallet.fields?.platformEarningsNaira) + platformShare) * 100) / 100;

    const newBalance = Math.round((balance - coins) * 100) / 100;
    const now = new Date().toISOString();

    const fields = {
      giftId: str(id),
      giftName: str(giftName),
      emoji: str(gift[0]),
      coins: integer(coins),
      grossNaira: decimal(gross),
      creatorShareNaira: decimal(creatorShare),
      platformShareNaira: decimal(platformShare),
      senderUid: str(user.uid),
      senderName: str(user.name),
      recipientUid: str(creator.uid),
      recipientName: str(creator.name),
      recipientHandle: str(creator.handle),
      status: str("confirmed"),
      createdAt: timestamp(now)
    };

    const receivedUrl = docUrl(base, "wallets/" + creator.uid + "/receivedGifts/" + id);
    const walletChanges = new Map();

    function walletChange(uid, snapshot) {
      if (!walletChanges.has(uid)) {
        walletChanges.set(uid, {
          url: docUrl(base, "wallets/" + uid),
          snapshot,
          fields: {}
        });
      }
      return walletChanges.get(uid);
    }

    walletChange(user.uid, senderWallet).fields.coinBalance = coinValue(newBalance);
    walletChange(creator.uid, creatorWallet).fields.creatorEarningsNaira = decimal(creatorEarnings);
    walletChange(OWNER_UID, ownerWallet).fields.platformEarningsNaira = decimal(ownerEarnings);

    const writes = [];
    for (const change of walletChanges.values()) {
      change.fields.updatedAt = timestamp(now);
      writes.push({
        update: { name: change.url, fields: change.fields },
        updateMask: { fieldPaths: Object.keys(change.fields) },
        currentDocument: { updateTime: change.snapshot.updateTime }
      });
    }

    writes.push(
      { update: { name: sentUrl, fields }, currentDocument: { exists: false } },
      { update: { name: receivedUrl, fields }, currentDocument: { exists: false } }
    );
        const recipientNoticeUrl = docUrl(
      base,
      "User/" + creator.uid + "/notifications/" + id + "_received"
    );
    const senderNoticeUrl = docUrl(
      base,
      "User/" + user.uid + "/notifications/" + id + "_sent"
    );

    const recipientNotice = {
      type: str("gift"),
      fromUid: str(user.uid),
      fromName: str(user.name),
      text: str("sent you a " + giftName + " gift " + gift[0]),
      giftId: str(id),
      giftName: str(giftName),
      emoji: str(gift[0]),
      coins: integer(coins),
      read: { booleanValue: false },
      createdAt: timestamp(now)
    };

    const senderNotice = {
      type: str("gift"),
      fromUid: str(user.uid),
      fromName: str("JC WALLET"),
      text: str("You sent " + giftName + " to " + creator.handle + "."),
      giftId: str(id),
      giftName: str(giftName),
      emoji: str(gift[0]),
      coins: integer(coins),
      read: { booleanValue: false },
      createdAt: timestamp(now)
    };

    writes.push(
      { update: { name: recipientNoticeUrl, fields: recipientNotice }, currentDocument: { exists: false } },
      { update: { name: senderNoticeUrl, fields: senderNotice }, currentDocument: { exists: false } }
    );

    const commit = await fetch(base + ":commit", {
      method: "POST",
      headers,
      body: JSON.stringify({ writes })
    });

    if (!commit.ok) {
      const detail = await commit.text();
      console.error("Gift commit failed", commit.status, detail.slice(0, 300));
      const duplicate = await readDoc(sentUrl, headers);

      if (duplicate) {
        const latest = await readDoc(senderUrl, headers);
        return send(res, 200, {
          success: true,
          alreadySent: true,
          giftId: id,
          giftName,
          emoji: gift[0],
          coins,
          recipientHandle: creator.handle,
          recipientName: creator.name,
          coinBalance: num(latest?.fields?.coinBalance),
          creatorShareNaira: creatorShare,
          platformShareNaira: platformShare,
          message: "Gift was delivered; duplicate confirmation recovered."
        });
      }

      return send(res, 409, {
        success: false,
        error: "The gift transaction could not be confirmed. Refresh your wallet before trying again."
      });
    }

    return send(res, 200, {
      success: true,
      giftId: id,
      giftName,
      emoji: gift[0],
      coins,
      recipientHandle: creator.handle,
      recipientName: creator.name,
      coinBalance: newBalance,
      grossNaira: gross,
      creatorShareNaira: creatorShare,
      platformShareNaira: platformShare,
      message: "Gift delivered successfully."
    });

  } catch (e) {
    console.error("JC gift endpoint:", e.message);
    return send(res, 500, {
      success: false,
      error: e.message || "Gift transaction failed."
    });
  }
};
