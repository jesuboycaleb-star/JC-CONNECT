'use strict';

const admin = require('firebase-admin');
const crypto = require('crypto');
const APP_ORIGIN = 'https://jc-connect.pages.dev';
const OWNER_UID = 'QssdDimBbcc4ohioUkOuICV3Dlw2';
const COIN_NAIRA = 15;
const CREATOR_SHARE = 0.70;
const GIFTS = {
  "Rose": {
    "emoji": "🌹",
    "coins": 10
  },
  "Love Letter": {
    "emoji": "💌",
    "coins": 15
  },
  "Candy": {
    "emoji": "🍬",
    "coins": 20
  },
  "Coffee": {
    "emoji": "☕",
    "coins": 25
  },
  "Heart": {
    "emoji": "❤️",
    "coins": 30
  },
  "Fire": {
    "emoji": "🔥",
    "coins": 40
  },
  "Star": {
    "emoji": "⭐",
    "coins": 50
  },
  "Butterfly": {
    "emoji": "🦋",
    "coins": 60
  },
  "Ice Cream": {
    "emoji": "🍦",
    "coins": 80
  },
  "Teddy Bear": {
    "emoji": "🧸",
    "coins": 100
  },
  "Flower Bouquet": {
    "emoji": "💐",
    "coins": 150
  },
  "Perfume": {
    "emoji": "🌸",
    "coins": 200
  },
  "Sunglasses": {
    "emoji": "😎",
    "coins": 250
  },
  "Guitar": {
    "emoji": "🎸",
    "coins": 300
  },
  "Cake": {
    "emoji": "🎂",
    "coins": 400
  },
  "Crown": {
    "emoji": "👑",
    "coins": 500
  },
  "Handbag": {
    "emoji": "👜",
    "coins": 600
  },
  "Watch": {
    "emoji": "⌚",
    "coins": 750
  },
  "Diamond Ring": {
    "emoji": "💍",
    "coins": 900
  },
  "Diamond": {
    "emoji": "💎",
    "coins": 1000
  },
  "Sports Car": {
    "emoji": "🏎️",
    "coins": 1500
  },
  "Rocket": {
    "emoji": "🚀",
    "coins": 2000
  },
  "Private Jet": {
    "emoji": "✈️",
    "coins": 3000
  },
  "Castle": {
    "emoji": "🏰",
    "coins": 4000
  },
  "Lion": {
    "emoji": "🦁",
    "coins": 5000
  },
  "Golden Crown": {
    "emoji": "👑",
    "coins": 6000
  },
  "Yacht": {
    "emoji": "🛥️",
    "coins": 7500
  },
  "Mansion": {
    "emoji": "🏠",
    "coins": 8000
  },
  "Superstar": {
    "emoji": "🌟",
    "coins": 9000
  },
  "Universe": {
    "emoji": "🌌",
    "coins": 10000
  },
  "Jollof Rice": {
    "emoji": "🍚",
    "coins": 120
  },
  "Suya": {
    "emoji": "🍢",
    "coins": 180
  },
  "Owambe": {
    "emoji": "🎉",
    "coins": 2500
  },
  "Aza Man": {
    "emoji": "🏦",
    "coins": 500
  },
  "Drop Aza": {
    "emoji": "💳",
    "coins": 1000
  },
  "Area Money": {
    "emoji": "💸",
    "coins": 3000
  },
  "Area Father": {
    "emoji": "👑",
    "coins": 5000
  },
  "Aza Don Land": {
    "emoji": "✅",
    "coins": 5000
  },
  "Odogwu Money": {
    "emoji": "🦁",
    "coins": 10000
  },
  "Big Boy Money": {
    "emoji": "💵",
    "coins": 15000
  },
  "Ashalugo Money": {
    "emoji": "💰",
    "coins": 20000
  },
  "Odogwu Spray": {
    "emoji": "🤑",
    "coins": 50000
  }
};

function reply(res, status, data) { return res.status(status).json(data); }
function applyCors(req, res) {
  const origin = req.headers.origin || '';
  if (origin === APP_ORIGIN) { res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}
function firebaseAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing.');
  const account = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error('Firebase service account is incomplete.');
  admin.initializeApp({ credential: admin.credential.cert({ projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key.replace(/\\n/g, '\n') }) });
  return admin;
}
module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return reply(res, 405, { success: false, error: 'Method not allowed.' });
  if ((req.headers.origin || '') !== APP_ORIGIN) return reply(res, 403, { success: false, error: 'Origin not allowed.' });
  try {
    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return reply(res, 401, { success: false, error: 'Please sign in to JC CONNECT.' });
    const firebase = firebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const uid = decoded.uid;
    const sessionId = String(req.body?.sessionId || '').trim();
    const giftName = String(req.body?.giftName || '');
    const requestId = String(req.body?.requestId || '');
    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(sessionId)) return reply(res, 400, { success: false, error: 'Invalid LIVE session.' });
    if (!/^[a-f0-9]{32}$/i.test(requestId)) return reply(res, 400, { success: false, error: 'Invalid gift request. Please try again.' });
    const gift = GIFTS[giftName];
    if (!gift) return reply(res, 400, { success: false, error: 'This gift is not in the approved JC LIVE catalogue.' });
    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(sessionId);
    const senderWalletRef = db.collection('wallets').doc(uid);
    const eventRef = sessionRef.collection('gifts').doc('JCL_' + requestId);
    const sentRef = senderWalletRef.collection('sentGifts').doc('JCL_' + requestId);
    const result = await db.runTransaction(async tx => {
      const [sessionSnap, senderSnap, eventSnap, sentSnap] = await Promise.all([tx.get(sessionRef), tx.get(senderWalletRef), tx.get(eventRef), tx.get(sentRef)]);
      if (!sessionSnap.exists) throw new Error('This livestream no longer exists.');
      const session = sessionSnap.data() || {};
      if (session.status !== 'live' || session.roomName !== sessionId) throw new Error('Gifts can only be sent during an active LIVE.');
      const hostId = String(session.hostId || '');
      if (!hostId) throw new Error('The LIVE host could not be verified.');
      if (hostId === uid) throw new Error('You cannot send gifts to your own livestream.');
      if (eventSnap.exists || sentSnap.exists) {
        const old = eventSnap.exists ? eventSnap.data() : sentSnap.data();
        if (old.senderUid !== uid || old.sessionId !== sessionId || old.giftName !== giftName) throw new Error('This gift request ID has already been used.');
        return { alreadySent: true, giftId: eventRef.id, coinBalance: Number(senderSnap.data()?.coinBalance || 0), creatorShareNaira: Number(old.creatorShareNaira || 0), platformShareNaira: Number(old.platformShareNaira || 0), hostName: old.recipientName || session.hostName || 'JC Creator' };
      }
      if (!senderSnap.exists) throw new Error('Your JC Wallet is not initialized. Open JC WALLET first.');
      const hostWalletRef = db.collection('wallets').doc(hostId);
      const ownerWalletRef = db.collection('wallets').doc(OWNER_UID);
      const [hostWalletSnap, ownerWalletSnap] = await Promise.all([tx.get(hostWalletRef), hostId === OWNER_UID ? Promise.resolve(null) : (uid === OWNER_UID ? Promise.resolve(null) : tx.get(ownerWalletRef))]);
      if (!hostWalletSnap.exists) throw new Error('The creator has not initialized JC WALLET. No coins were deducted.');
      const senderWallet = senderSnap.data() || {};
      const hostWallet = hostWalletSnap.data() || {};
      const ownerWallet = uid === OWNER_UID ? senderWallet : hostId === OWNER_UID ? hostWallet : (ownerWalletSnap?.data() || {});
      if (uid !== OWNER_UID && hostId !== OWNER_UID && !ownerWalletSnap?.exists) throw new Error('JC CONNECT platform wallet is not initialized. No coins were deducted.');
      const coins = gift.coins;
      const balance = Number(senderWallet.coinBalance || 0);
      if (!Number.isSafeInteger(balance) || balance < coins) throw new Error('Insufficient JC Coins. No coins were deducted.');
      const grossNaira = coins * COIN_NAIRA;
      const creatorShareNaira = Math.round(grossNaira * CREATOR_SHARE * 100) / 100;
      const platformShareNaira = Math.round((grossNaira - creatorShareNaira) * 100) / 100;
      const hostName = String(session.hostName || session.displayName || 'JC Creator');
      const senderName = String(decoded.name || decoded.displayName || 'JC Member');
      const event = { giftId: eventRef.id, sessionId, giftName, emoji: gift.emoji, coins, grossNaira, creatorShareNaira, platformShareNaira, senderUid: uid, senderName, recipientUid: hostId, recipientName: hostName, status: 'confirmed', createdAt: firebase.firestore.FieldValue.serverTimestamp() };
      // All reads are complete before writes. Firestore commits the debit, split, history and LIVE animation event atomically.
      tx.update(senderWalletRef, { coinBalance: balance - coins, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      tx.update(hostWalletRef, { creatorEarningsNaira: Math.round((Number(hostWallet.creatorEarningsNaira || 0) + creatorShareNaira) * 100) / 100, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      if (uid !== OWNER_UID && hostId !== OWNER_UID) tx.update(ownerWalletRef, { platformEarningsNaira: Math.round((Number(ownerWallet.platformEarningsNaira || 0) + platformShareNaira) * 100) / 100, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      else if (uid === OWNER_UID) tx.update(senderWalletRef, { platformEarningsNaira: Math.round((Number(ownerWallet.platformEarningsNaira || 0) + platformShareNaira) * 100) / 100, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      else tx.update(hostWalletRef, { platformEarningsNaira: Math.round((Number(ownerWallet.platformEarningsNaira || 0) + platformShareNaira) * 100) / 100, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      tx.create(eventRef, event);
      tx.create(sentRef, event);
      tx.create(hostWalletRef.collection('receivedGifts').doc(eventRef.id), event);
      return { alreadySent: false, giftId: eventRef.id, coinBalance: balance - coins, creatorShareNaira, platformShareNaira, hostName };
    });
    return reply(res, 200, { success: true, ...result, giftName, emoji: gift.emoji, coins, sessionId, message: result.alreadySent ? 'Gift was already delivered.' : 'LIVE gift delivered successfully.' });
  } catch (error) {
    console.error('JC LIVE gift error:', error.message || error);
    const message = error.message || 'The gift transaction could not be confirmed.';
    const status = /sign in/i.test(message) ? 401 : /insufficient|cannot send|only during|not initialized|no longer exists|not in the approved|host could not/i.test(message) ? 409 : 500;
    return reply(res, status, { success: false, error: message });
  }
};
