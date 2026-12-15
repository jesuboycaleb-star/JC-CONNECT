
'use strict';

const admin = require('firebase-admin');

const APP_ORIGIN = 'https://jc-connect.pages.dev';
const OWNER_UID = 'QssdDimBbcc4ohioUkOuICV3Dlw2';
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
    return reply(res, 405, {
      success: false,
      error: 'Method not allowed.'
    });
  }

  if ((req.headers.origin || '') !== APP_ORIGIN) {
    return reply(res, 403, {
      success: false,
      error: 'Origin not allowed.'
    });
  }

  try {
    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return reply(res, 401, {
        success: false,
        error: 'Please sign in to JC CONNECT.'
      });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const uid = decoded.uid;

    const sessionId = String(req.body?.sessionId || '').trim();
    const giftName = String(req.body?.giftName || '');
    const requestId = String(req.body?.requestId || '');

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(sessionId)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid LIVE session.'
      });
    }

    if (!/^[a-f0-9]{32}$/i.test(requestId)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid gift request. Please try again.'
      });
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
    const eventId = 'JCL_' + requestId;
    const eventRef = sessionRef.collection('gifts').doc(eventId);
    const sentRef = senderWalletRef.collection('sentGifts').doc(eventId);

    const result = await db.runTransaction(async tx => {
      const [sessionSnap, senderSnap, eventSnap, sentSnap] =
        await Promise.all([
          tx.get(sessionRef),
          tx.get(senderWalletRef),
          tx.get(eventRef),
          tx.get(sentRef)
        ]);

      if (!sessionSnap.exists) {
        throw new Error('This livestream no longer exists.');
      }

      const session = sessionSnap.data() || {};

      if (session.status !== 'live' || session.roomName !== sessionId) {
        throw new Error('Gifts can only be sent during an active LIVE.');
      }

      const hostId = String(session.hostId || '');

      if (!hostId) {
        throw new Error('The LIVE host could not be verified.');
      }

      if (hostId === uid) {
        throw new Error('You cannot send gifts to your own livestream.');
      }

      if (eventSnap.exists || sentSnap.exists) {
        const old = eventSnap.exists
          ? eventSnap.data()
          : sentSnap.data();

        if (
          old.senderUid !== uid ||
          old.sessionId !== sessionId ||
          old.giftName !== giftName
        ) {
          throw new Error('This gift request ID has already been used.');
        }

        return {
          alreadySent: true,
          giftId: eventId,
          coinBalance: Number(senderSnap.data()?.coinBalance || 0),
          creatorShareNaira: Number(old.creatorShareNaira || 0),
          platformShareNaira: Number(old.platformShareNaira || 0),
          hostName: old.recipientName || session.hostName || 'JC Creator'
        };
      }

      if (!senderSnap.exists) {
        throw new Error('Your JC Wallet is not initialized. Open JC WALLET first.');
      }

      const hostWalletRef = db.collection('wallets').doc(hostId);
      const ownerWalletRef = db.collection('wallets').doc(OWNER_UID);

      const hostWalletSnap = await tx.get(hostWalletRef);

      if (!hostWalletSnap.exists) {
        throw new Error('The creator has not initialized JC WALLET. No coins were deducted.');
      }

      let ownerWalletSnap = null;

      if (uid !== OWNER_UID && hostId !== OWNER_UID) {
        ownerWalletSnap = await tx.get(ownerWalletRef);
      }

      if (
        uid !== OWNER_UID &&
        hostId !== OWNER_UID &&
        !ownerWalletSnap.exists
      ) {
        throw new Error('JC CONNECT platform wallet is not initialized. No coins were deducted.');
      }

      const senderWallet = senderSnap.data() || {};
      const hostWallet = hostWalletSnap.data() || {};

      const ownerWallet = uid === OWNER_UID
        ? senderWallet
        : hostId === OWNER_UID
          ? hostWallet
          : (ownerWalletSnap.data() || {});

      const coins = gift[1];
      const balance = Number(senderWallet.coinBalance || 0);

      if (!Number.isFinite(balance) || balance < 0 || balance < coins) {
        throw new Error('Insufficient JC Coins. No coins were deducted.');
      }

      const newBalance = Math.round((balance - coins) * 100) / 100;

      const grossNaira = coins * COIN_NAIRA;
      const creatorShareNaira =
        Math.round(grossNaira * CREATOR_SHARE * 100) / 100;
      const platformShareNaira =
        Math.round((grossNaira - creatorShareNaira) * 100) / 100;

      const hostName = String(
        session.hostName || session.displayName || 'JC Creator'
      );

      const senderName = String(
        decoded.name ||
        decoded.displayName ||
        decoded.email?.split('@')[0] ||
        'JC Member'
      );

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
        recipientUid: hostId,
        recipientName: hostName,
        status: 'confirmed',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      const senderUpdate = {
        coinBalance: newBalance,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      if (uid === OWNER_UID) {
        senderUpdate.platformEarningsNaira =
          Math.round(
            (Number(ownerWallet.platformEarningsNaira || 0) +
              platformShareNaira) * 100
          ) / 100;
      }

      tx.update(senderWalletRef, senderUpdate);

      const hostUpdate = {
        creatorEarningsNaira:
          Math.round(
            (Number(hostWallet.creatorEarningsNaira || 0) +
              creatorShareNaira) * 100
          ) / 100,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      if (hostId === OWNER_UID) {
        hostUpdate.platformEarningsNaira =
          Math.round(
            (Number(ownerWallet.platformEarningsNaira || 0) +
              platformShareNaira) * 100
          ) / 100;
      }

      tx.update(hostWalletRef, hostUpdate);

      if (uid !== OWNER_UID && hostId !== OWNER_UID) {
        tx.update(ownerWalletRef, {
          platformEarningsNaira:
            Math.round(
              (Number(ownerWallet.platformEarningsNaira || 0) +
                platformShareNaira) * 100
            ) / 100,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }

      tx.create(eventRef, event);
      tx.create(sentRef, event);

      tx.create(
        hostWalletRef.collection('receivedGifts').doc(eventId),
        event
      );

      return {
        alreadySent: false,
        giftId: eventId,
        coinBalance: newBalance,
        creatorShareNaira,
        platformShareNaira,
        hostName
      };
    });

    return reply(res, 200, {
      success: true,
      ...result,
      giftName,
      emoji: gift[0],
      coins: gift[1],
      sessionId,
      message: result.alreadySent
        ? 'Gift was already delivered.'
        : 'LIVE gift delivered successfully.'
    });

  } catch (error) {
    console.error('JC LIVE gift error:', error.message || error);

    const message =
      error.message || 'The gift transaction could not be confirmed.';

    const status = /sign in/i.test(message)
      ? 401
      : /insufficient|cannot send|only during|not initialized|no longer exists|not in the approved|host could not|already been used/i.test(message)
        ? 409
        : 500;

    return reply(res, status, {
      success: false,
      error: message
    });
  }
};
