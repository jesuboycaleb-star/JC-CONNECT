
import { json, preflight, originAllowed, getBearer, authenticate, bodyJson, googleAccessToken, firestoreBase, docUrl, firestoreHeaders, readDoc, fieldValue, num, str, integer, decimal, timestamp } from "./_shared.js";

const COIN_NAIRA = 15;
const CREATOR_SHARE = 0.70;

const GIFTS = {
  "Rose": ["🌹",5], "Heart": ["❤️",10], "Coffee": ["☕",15], "Chocolate": ["🍫",20], "Love Letter": ["💌",25], "Teddy Bear": ["🧸",30], "Bouquet": ["💐",40], "Crown": ["👑",50], "Diamond": ["💎",100], "Star": ["⭐",5], "Confetti": ["🎉",10], "Balloon": ["🎈",15], "Cake": ["🎂",25], "Fireworks": ["🎆",40], "Trophy": ["🏆",60], "Medal": ["🏅",75], "Champagne Pop": ["🍾",100], "Music Note": ["🎵",5], "Headphones": ["🎧",15], "Microphone": ["🎤",25], "Guitar": ["🎸",40], "Drum": ["🥁",50], "DJ Set": ["🎛️",75], "Disco Ball": ["🪩",100], "Coffee Cup": ["🥤",5], "Pizza": ["🍕",10], "Burger": ["🍔",15], "Ice Cream": ["🍦",20], "Pizza Box": ["🍱",25], "Sneakers": ["👟",35], "Camera": ["📸",45], "Rocket": ["🚀",60], "Sports Car": ["🏎️",100], "Yacht": ["🛥️",150], "Private Jet": ["✈️",200], "Castle": ["🏰",250], "Planet": ["🪐",300], "Lion": ["🦁",400], "Phoenix": ["🔥",500], "Universe": ["🌌",750], "Galaxy": ["🌠",1000], "Legend": ["🐉",1500], "Naija Love Birds": ["🕊️",35], "Ankara Love Set": ["👗",45], "Aso Ebi Couple": ["🧵",55], "Royal Gele": ["👑",60], "Agbada Gentleman": ["🤵",65], "Coral Bead Love": ["📿",70], "Promise Ring": ["💍",80], "Forever Ring": ["💎",120], "Love Letter from Naija": ["💌",25], "My Owambe Date": ["🎊",50], "Wedding Bells": ["🔔",100], "Bridal Bouquet": ["💐",75], "Suya Date Night": ["🍢",30], "Jollof for Two": ["🍛",35], "Puff-Puff Sweetheart": ["🍩",20], "Zobo Sweetheart": ["🧃",20], "Palm Wine Toast": ["🥂",40], "Malt for My Love": ["🥤",25], "Highlife Serenade": ["🎷",55], "Talking Drum Romance": ["🪘",60], "Lagos Sunset Date": ["🌇",85], "Beachside Romance": ["🏖️",90], "Matching Outfits": ["👕",70], "My Person": ["🫶",45], "Omo Mi Treasure": ["❤️",50], "Sweet Wahala": ["😘",40], "Naija Royal Couple": ["👑",150], "Our Love Story": ["💞",200]
};

async function findCreator(base, headers, handle) {
  const r = await fetch(base + ":runQuery", {
    method: "POST",
    headers,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "User" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "handle" },
            op: "EQUAL",
            value: str(handle)
          }
        },
        limit: 2
      }
    })
  });

  const rows = await r.json().catch(() => []);
  if (!r.ok) throw new Error("Creator lookup failed.");

  const docs = (Array.isArray(rows) ? rows : [])
    .filter(x => x.document)
    .map(x => x.document);

  if (!docs.length) {
    throw new Error("No JC CONNECT account was found for " + handle + ".");
  }
  if (docs.length > 1) {
    throw new Error("That username is not unique. Please contact support.");
  }

  const d = docs[0];
  return {
    uid: d.name.split("/").pop(),
    name: fieldValue(d.fields?.displayName) || "JC Creator",
    handle: fieldValue(d.fields?.handle) || handle
  };
}

async function giftHistory(base, headers, uid) {
  const r = await fetch(
    docUrl(base, "wallets/" + uid + "/receivedGifts") + "?pageSize=50",
    { headers }
  );

  if (r.status === 404) return [];
  if (!r.ok) throw new Error("Creator gift history could not be loaded.");

  const d = await r.json().catch(() => ({}));

  return (d.documents || [])
    .map(x => ({
      giftName: fieldValue(x.fields?.giftName) || "Gift",
      emoji: fieldValue(x.fields?.emoji) || "🎁",
      coins: num(x.fields?.coins),
      creatorShareNaira: num(x.fields?.creatorShareNaira),
      senderName: fieldValue(x.fields?.senderName) || "JC CONNECT member",
      createdAt: fieldValue(x.fields?.createdAt)
    }))
    .sort((a, b) =>
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);

  if (request.method !== "POST") {
    return json(request, { success: false, error: "Method not allowed." }, 405);
  }

  if (!originAllowed(request)) {
    return json(request, { success: false, error: "Origin not allowed." }, 403);
  }

  try {
    const token = getBearer(request);
    if (!token) {
      return json(request, { success: false, error: "Please sign in first." }, 401);
    }

    const user = await authenticate(token, env);
    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);
    const body = await bodyJson(request);
    const action = String(body.action || "send");

    if (action === "history") {
      return json(request, {
        success: true,
        gifts: await giftHistory(base, headers, user.uid)
      });
    }

    if (action !== "send") {
      return json(request, { success: false, error: "Unknown gift action." }, 400);
    }

    const giftName = String(body.giftName || "");
    const gift = GIFTS[giftName];
    const handle = String(body.recipientHandle || "").trim();

    if (!gift) {
      return json(request, {
        success: false,
        error: "That gift is not in the approved catalogue."
      }, 400);
    }

    if (!/^@[a-zA-Z0-9_]{3,30}$/.test(handle)) {
      return json(request, {
        success: false,
        error: "Enter a valid creator username."
      }, 400);
    }

    const creator = await findCreator(base, headers, handle);

    if (creator.uid === user.uid) {
      return json(request, {
        success: false,
        error: "You cannot send a gift to your own account."
      }, 400);
    }

    const senderUrl = docUrl(base, "wallets/" + user.uid);
    const creatorUrl = docUrl(base, "wallets/" + creator.uid);

    const [senderWallet, creatorWallet] = await Promise.all([
      readDoc(senderUrl, headers),
      readDoc(creatorUrl, headers)
    ]);

    if (!senderWallet) {
      return json(request, {
        success: false,
        error: "Your wallet is not initialized. Reopen JC WALLET and try again."
      }, 409);
    }

    if (!creatorWallet) {
      return json(request, {
        success: false,
        error: "This creator has not initialized JC WALLET. No coins were deducted."
      }, 409);
    }

    const requestId = String(body.requestId || "");

    if (!/^[a-f0-9]{32}$/i.test(requestId)) {
      return json(request, {
        success: false,
        error: "Invalid gift request. Please try again."
      }, 400);
    }

    const id = "JCG_" + requestId;
    const sentUrl = docUrl(
      base,
      "wallets/" + user.uid + "/sentGifts/" + id
    );

    const previous = await readDoc(sentUrl, headers);

    if (previous) {
      const old = previous.fields || {};

      if (
        fieldValue(old.senderUid) !== user.uid ||
        fieldValue(old.recipientUid) !== creator.uid ||
        fieldValue(old.giftName) !== giftName
      ) {
        return json(request, {
          success: false,
          error: "This gift request ID has already been used."
        }, 409);
      }

      const latestSender = await readDoc(senderUrl, headers);

      return json(request, {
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
        message: "This gift was already delivered."
      });
    }

    const coins = gift[1];
    const balance = num(senderWallet.fields?.coinBalance);

    if (!Number.isSafeInteger(balance) || balance < coins) {
      return json(request, {
        success: false,
        error: "Insufficient JC Coins. No coins were deducted."
      }, 400);
    }

    const gross = coins * COIN_NAIRA;
    const creatorShare = Math.round(gross * CREATOR_SHARE * 100) / 100;
    const platformShare = Math.round((gross - creatorShare) * 100) / 100;
    const earnings = Math.round(
      (num(creatorWallet.fields?.creatorEarningsNaira) + creatorShare) * 100
    ) / 100;
    const newBalance = balance - coins;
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

    const receivedUrl = docUrl(
      base,
      "wallets/" + creator.uid + "/receivedGifts/" + id
    );

    const commit = await fetch(base + ":commit", {
      method: "POST",
      headers,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: senderUrl,
              fields: {
                coinBalance: integer(newBalance),
                updatedAt: timestamp(now)
              }
            },
            updateMask: {
              fieldPaths: ["coinBalance", "updatedAt"]
            },
            currentDocument: {
              updateTime: senderWallet.updateTime
            }
          },
          {
            update: {
              name: creatorUrl,
              fields: {
                creatorEarningsNaira: decimal(earnings),
                updatedAt: timestamp(now)
              }
            },
            updateMask: {
              fieldPaths: ["creatorEarningsNaira", "updatedAt"]
            },
            currentDocument: {
              updateTime: creatorWallet.updateTime
            }
          },
          {
            update: {
              name: sentUrl,
              fields
            },
            currentDocument: {
              exists: false
            }
          },
          {
            update: {
              name: receivedUrl,
              fields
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

      console.error(
        "Gift commit failed",
        commit.status,
        detail.slice(0, 350)
      );

      const duplicate = await readDoc(sentUrl, headers);

      if (duplicate) {
        const latest = await readDoc(senderUrl, headers);

        return json(request, {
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
          message: "Gift was delivered; duplicate confirmation recovered."
        });
      }

      return json(request, {
        success: false,
        error: "The gift transaction could not be confirmed. Refresh your wallet before trying again."
      }, 409);
    }

    return json(request, {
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
      platformShareNaira: platformShare
    });

  } catch (e) {
    console.error("JC gift endpoint error", e.message);

    return json(request, {
      success: false,
      error: e.message || "Gift transaction failed."
    }, 500);
  }
  }
                            
