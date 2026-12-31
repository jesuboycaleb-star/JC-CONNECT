'use strict';

const admin = require('firebase-admin');

const APP_ORIGIN = 'https://jc-connect.pages.dev';
const OWNER_UID = 'QssdDimBbcc4ohioUkOuICV3Dlw2';
const COIN_NAIRA = 15;
const CREATOR_SHARE = 0.70;

const GIFTS = {
  "Rose": ["🌹", 5], "Heart": ["❤️", 10], "Coffee": ["☕", 15],
  "Chocolate": ["🍫", 20], "Love Letter": ["💌", 25],
  "Teddy Bear": ["🧸", 30], "Bouquet": ["💐", 40],
  "Crown": ["👑", 50], "Diamond": ["💎", 100],
  "Star": ["⭐", 105], "Confetti": ["🎉", 110],
  "Balloon": ["🎈", 150], "Cake": ["🎂", 160],
  "Fireworks": ["🎆", 115], "Trophy": ["🏆", 120],
  "Medal": ["🏅", 180], "Champagne Pop": ["🍾", 125],
  "Music Note": ["🎵", 165], "Headphones": ["🎧", 155],
  "Microphone": ["🎤", 185], "Guitar": ["🎸", 230],
  "Drum": ["🥁", 335], "DJ Set": ["🎛️", 340],
  "Disco Ball": ["🪩", 450], "Coffee Cup": ["🥤", 190],
  "Pizza": ["🍕", 140], "Burger": ["🍔", 170],
  "Ice Cream": ["🍦", 220], "Pizza Box": ["🍱", 215],
  "Sneaker": ["👟", 355], "Camera": ["📸", 1275],
  "Pocket": ["👝", 1260], "Sport Car": ["🏎️", 1500],
  "Yacht": ["🛥️", 1555], "Private": ["✈️", 1605],
  "Castle": ["🏰", 1580], "Planet": ["🪐", 1620],
  "Lion": ["🦁", 1700], "Phoenix": ["🔥", 1900],
  "Universe": ["🌌", 5000], "Galaxy": ["🌠", 3000],
  "Legend": ["🐉", 4000], "Naija Love Bird": ["🕊️", 1715],
  "Ankara Love Set": ["👗", 1350], "Aso Ebi Couple": ["🧵", 1345],
  "Royal Gele": ["👑", 1375], "Agbada Gentleman": ["🤵", 1415],
  "Coral Bead Love": ["📿", 1525], "Promise Ring": ["💍", 1875],
  "Forever Ring": ["💎", 1890], "Love Letter from Naija": ["💌", 360],
  "My Owambe Date": ["🎊", 535], "Wedding Bell": ["🔔", 420],
  "Bridal Bouquet": ["💐", 755], "Suya Date Night": ["🍢", 305],
  "Jollof for Two": ["🍛", 365], "Puff Puff Sweetheart": ["🍩", 130],
  "Zobo Sweetheart": ["🧃", 175], "Palm Wine Toast": ["🥂", 405],
  "Malt for My Love": ["🥤", 255], "Highlife Serenade": ["🎷", 555],
  "Talking Drum Romance": ["🪘", 1610], "Lagos Sunset Date": ["🌇", 1850],
  "Beachside Romance": ["🏖️", 2900], "Matching Outfit": ["👕", 1705],
  "My Person": ["🫶", 1445], "Omo Mi Treasure": ["❤️", 1505],
  "Sweet Wahala": ["😘", 2400], "Naija Royal Couple": ["👑", 1560],
  "Our Love Story": ["💞", 2000]
};

function reply(res, status, data) {
  return res.status(status).json(data);
}

function applyCors(req, res) {
  const origin = req.headers.origin || '';
  if (origin === APP_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function getFirebaseAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing.');
  const account = JSON.parse(
    raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  );
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new Error('Firebase service account is incomplete.');
  }
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: account.project_id,
      clientEmail: account.client_email,
      privateKey: account.private_key.replace(/\\n/g, '\n')
    })
  });
  return admin;
}

module.exports = async function handler(req, res) {
  applyCors(req, res);

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return reply(res, 405, { success: false, error: 'Method not allowed.' });
  }
  if ((req.headers.origin || '') !== APP_ORIGIN) {
    return reply(res, 403, { success: false, error: 'Origin not allowed.' });
  }

  try {
    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return reply(res, 401, { success: false, error: 'Please sign in to JC CONNECT.' });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const uid = decoded.uid;
    const sessionId = String(req.body?.sessionId || '').trim();
    const giftName = String(req.body?.giftName || '');
    const recipientUid = String(req.body?.recipientUid || '').trim();
    const requestId = String(req.body?.requestId || '');

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(sessionId)) {
      return reply(res, 400, { success: false, error: 'Invalid LIVE session.' });
    }
    if (!/^[a-f0-9]{32}$/i.test(requestId)) {
      return reply(res, 400, { success: false, error: 'Invalid gift request. Please try again.' });
    }
    if (!recipientUid || recipientUid.length > 128) {
      return reply(res, 400, { success: false, error: 'Please choose a valid gift recipient.' });
    }
    if (recipientUid === uid) {
      return reply(res, 409, { success: false, error: 'You cannot send a gift to yourself.' });
    }

    const gift = GIFTS[giftName];
    if (!gift) {
      return reply(res, 400, {
        success: false,
        error: 'This gift is not in the approved JC CONNECT catalogue.'
      });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(sessionId);
    const senderWalletRef = db.collection('wallets').doc(uid);
    const recipientWalletRef = db.collection('wallets').doc(recipientUid);
    const recipientProfileRef = db.collection('PublicProfiles').doc(recipientUid);
    const eventId = 'JCL_' + requestId;
    const eventRef = sessionRef.collection('gifts').doc(eventId);
    const sentRef = senderWalletRef.collection('sentGifts').doc(eventId);
    const receivedRef = recipientWalletRef.collection('receivedGifts').doc(eventId);

    const result = await db.runTransaction(async tx => {
      const [sessionSnap, senderSnap, recipientSnap, profileSnap, eventSnap, sentSnap] =
        await Promise.all([
          tx.get(sessionRef),
          tx.get(senderWalletRef),
          tx.get(recipientWalletRef),
          tx.get(recipientProfileRef),
          tx.get(eventRef),
          tx.get(sentRef)
        ]);

      if (!sessionSnap.exists) throw new Error('This livestream no longer exists.');
      const session = sessionSnap.data() || {};
      if (session.status !== 'live' || session.roomName !== sessionId) {
        throw new Error('Gifts can only be sent from an active LIVE.');
      }
      if (!profileSnap.exists) {
        throw new Error('The selected recipient is not a registered public JC CONNECT member.');
      }
      if (!senderSnap.exists) {
        throw new Error('Your JC Wallet is not initialized. Open JC WALLET first.');
      }
      if (eventSnap.exists || sentSnap.exists) {
        const old = eventSnap.exists ? eventSnap.data() : sentSnap.data();
        if (
          old.senderUid !== uid ||
          old.sessionId !== sessionId ||
          old.giftName !== giftName ||
          old.recipientUid !== recipientUid
        ) {
          throw new Error('This gift request ID has already been used.');
        }
        return {
          alreadySent: true,
          giftId: eventId,
          coinBalance: Number(senderSnap.data()?.coinBalance || 0),
          creatorShareNaira: Number(old.creatorShareNaira || 0),
          platformShareNaira: Number(old.platformShareNaira || 0),
          recipientUid: old.recipientUid,
          recipientName: old.recipientName || 'JC Member'
        };
      }

      const senderWallet = senderSnap.data() || {};
      // A registered member can receive a gift even if they have never opened
      // JC WALLET; create their wallet record with zero starting balance.
      const recipientWallet = recipientSnap.exists ? (recipientSnap.data() || {}) : {
        coinBalance: 0,
        creatorEarningsNaira: 0,
        platformEarningsNaira: 0
      };
      const recipientProfile = profileSnap.data() || {};
      const coins = gift[1];
      const balance = Number(senderWallet.coinBalance || 0);
      if (!Number.isFinite(balance) || balance < 0 || balance < coins) {
        throw new Error('Insufficient JC Coins. No coins were deducted.');
      }

      const newBalance = Math.round((balance - coins) * 100) / 100;
      const grossNaira = coins * COIN_NAIRA;
      const creatorShareNaira = Math.round(grossNaira * CREATOR_SHARE * 100) / 100;
      const platformShareNaira = Math.round((grossNaira - creatorShareNaira) * 100) / 100;

      const recipientName = String(
        recipientProfile.displayName ||
        recipientProfile.name ||
        recipientProfile.username ||
        recipientProfile.handle ||
        'JC Member'
      ).slice(0, 80);

      const senderName = String(
        decoded.name ||
        decoded.displayName ||
        decoded.email?.split('@')[0] ||
        'JC Member'
      ).slice(0, 80);

      const event = {
        giftId: eventId,
        sessionId,
        giftName,
        emoji: gift[0],
        coins,
        grossNaira,
        creatorShareNaira,
        platformShareNaira,
        senderUid: uid,
        senderName,
        recipientUid,
        recipientName,
        // Record host for context, but credit the selected recipient.
        hostUid: String(session.hostId || ''),
        hostName: String(session.hostName || session.displayName || 'JC Creator'),
        status: 'confirmed',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      const updates = new Map();
      const addUpdate = (walletUid, patch) => {
        const current = updates.get(walletUid) || {};
        updates.set(walletUid, { ...current, ...patch });
      };
      const stamp = firebase.firestore.FieldValue.serverTimestamp();

      addUpdate(uid, {
        coinBalance: newBalance,
        updatedAt: stamp
      });

      addUpdate(recipientUid, {
        creatorEarningsNaira:
          Math.round((Number(recipientWallet.creatorEarningsNaira || 0) + creatorShareNaira) * 100) / 100,
        updatedAt: stamp
      });

      // Platform share always goes to the configured owner wallet. If the
      // sender or recipient is the owner, combine fields in that same update.
      if (platformShareNaira > 0) {
        let ownerSnapData;
        if (uid === OWNER_UID) ownerSnapData = senderWallet;
        else if (recipientUid === OWNER_UID) ownerSnapData = recipientWallet;
        else {
          const ownerRef = db.collection('wallets').doc(OWNER_UID);
          const ownerSnap = await tx.get(ownerRef);
          if (!ownerSnap.exists) {
            throw new Error('JC CONNECT platform wallet is not initialized. No coins were deducted.');
          }
          ownerSnapData = ownerSnap.data() || {};
        }
        const existingOwnerUpdate = updates.get(OWNER_UID) || {};
        addUpdate(OWNER_UID, {
          platformEarningsNaira:
            Math.round((Number(existingOwnerUpdate.platformEarningsNaira ?? ownerSnapData.platformEarningsNaira ?? 0) + platformShareNaira) * 100) / 100,
          updatedAt: stamp
        });
      }

      for (const [walletUid, patch] of updates.entries()) {
        tx.set(db.collection('wallets').doc(walletUid), patch, { merge: true });
      }

      tx.create(eventRef, event);
      tx.create(sentRef, event);
      tx.create(receivedRef, event);

      return {
        alreadySent: false,
        giftId: eventId,
        coinBalance: newBalance,
        creatorShareNaira,
        platformShareNaira,
        recipientUid,
        recipientName
      };
    });

    return reply(res, 200, {
      success: true,
      ...result,
      giftName,
      emoji: gift[0],
      coins: gift[1],
      sessionId,
      message: result.alreadySent ? 'Gift was already delivered.' : 'LIVE gift delivered successfully.'
    });
  } catch (error) {
    console.error('JC LIVE gift error:', error.message || error);
    const message = error.message || 'The gift transaction could not be confirmed.';
    const status = /sign in/i.test(message) ? 401
      : /insufficient|cannot send|only from|not initialized|no longer exists|not in the approved|not a registered|choose a valid|already been used/i.test(message)
        ? 409 : 500;
    return reply(res, status, { success: false, error: message });
  }
};
