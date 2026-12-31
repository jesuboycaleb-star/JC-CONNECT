'use strict';

const admin = require('firebase-admin');
const { AccessToken } = require('livekit-server-sdk');

const APP_ORIGIN = 'https://jc-connect.pages.dev';
const MAX_GUESTS = 7;
const TOKEN_TTL = '2h';
const RESERVATION_TTL_MS = 2 * 60 * 60 * 1000;

function reply(res, status, data) {
  return res.status(status).json(data);
}

function applyCors(req, res) {
  if ((req.headers.origin || '') === APP_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
}

function getFirebaseAdmin() {
  if (admin.apps?.length) return admin;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing.');

  const account = JSON.parse(
    raw.trim().startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8')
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

/*
 * Reserve one of the seven guest places atomically.
 * Every guest-token request writes the same liveSessions document in a
 * Firestore transaction. Concurrent requests therefore conflict/retry
 * instead of both claiming the last available place.
 *
 * Reservations expire after the same two-hour period as the LiveKit token.
 * A returning guest renews their own reservation and does not take a second
 * place. End Live makes the session ineligible for all new tokens.
 */
async function reserveGuestPlace(db, sessionRef, uid, roomName) {
  return db.runTransaction(async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists) {
      return { error: 'LIVE session was not found.', status: 404 };
    }

    const session = sessionSnap.data() || {};
    if (session.roomName !== roomName) {
      return { error: 'LIVE room does not match its session.', status: 409 };
    }
    if (session.status !== 'live' || session.hostId === uid) {
      return {
        error: 'You are not authorized to join as a LIVE guest.',
        status: 403
      };
    }

    const inviteRef = sessionRef.collection('guestInvites').doc(uid);
    const inviteSnap = await transaction.get(inviteRef);
    if (!inviteSnap.exists || inviteSnap.data()?.status !== 'accepted') {
      return {
        error: 'Accept the host invitation before joining as a guest.',
        status: 403
      };
    }

    const now = Date.now();
    const current = session.guestTokenReservations &&
      typeof session.guestTokenReservations === 'object'
      ? session.guestTokenReservations
      : {};

    const reservations = {};
    for (const [guestUid, expiry] of Object.entries(current)) {
      const expiryMs = typeof expiry === 'number'
        ? expiry
        : (expiry && typeof expiry.toMillis === 'function' ? expiry.toMillis() : 0);
      if (expiryMs > now) reservations[guestUid] = expiryMs;
    }

    // Renew an existing reservation for this member without using another slot.
    const alreadyReserved = Object.prototype.hasOwnProperty.call(reservations, uid);
    if (!alreadyReserved && Object.keys(reservations).length >= MAX_GUESTS) {
      return {
        error: 'This LIVE room is full. A maximum of 7 guests can join.',
        status: 409,
        code: 'LIVE_GUEST_LIMIT_REACHED',
        maxGuests: MAX_GUESTS
      };
    }

    reservations[uid] = now + RESERVATION_TTL_MS;
    transaction.update(sessionRef, {
      guestTokenReservations: reservations,
      guestTokenReservationUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return { session };
  });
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
      return reply(res, 401, {
        success: false,
        error: 'JC CONNECT sign-in is required.'
      });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const roomName = String(req.body?.roomName || '').trim();
    const role = String(req.body?.role || '').trim().toLowerCase();

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      return reply(res, 400, { success: false, error: 'Invalid LIVE room name.' });
    }
    if (!['host', 'viewer', 'guest'].includes(role)) {
      return reply(res, 400, { success: false, error: 'Invalid LIVE participant role.' });
    }

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !livekitUrl || !/^wss:\/\//i.test(livekitUrl)) {
      return reply(res, 500, {
        success: false,
        error: 'LiveKit server configuration is missing or invalid.'
      });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(roomName);
    let session;

    if (role === 'guest') {
      const reservation = await reserveGuestPlace(db, sessionRef, decoded.uid, roomName);
      if (reservation.error) {
        return reply(res, reservation.status, {
          success: false,
          error: reservation.error,
          ...(reservation.code ? { code: reservation.code } : {}),
          ...(reservation.maxGuests ? { maxGuests: reservation.maxGuests } : {})
        });
      }
      session = reservation.session;
    } else {
      const sessionSnap = await sessionRef.get();
      if (!sessionSnap.exists) {
        return reply(res, 404, { success: false, error: 'LIVE session was not found.' });
      }
      session = sessionSnap.data() || {};
      if (session.roomName !== roomName) {
        return reply(res, 409, { success: false, error: 'LIVE room does not match its session.' });
      }

      if (role === 'host') {
        if (session.hostId !== decoded.uid) {
          return reply(res, 403, { success: false, error: 'Only the session owner can broadcast.' });
        }
        if (!['starting', 'live', 'reconnecting'].includes(session.status)) {
          return reply(res, 409, { success: false, error: 'This LIVE session cannot be started.' });
        }
      }

      if (role === 'viewer') {
        if (session.status !== 'live') {
          return reply(res, 409, { success: false, error: 'This creator is not currently live.' });
        }
        if (session.hostId === decoded.uid) {
          return reply(res, 403, { success: false, error: 'The host cannot join as a viewer.' });
        }
      }
    }

    const identity = decoded.uid;
    const displayName = decoded.name || decoded.email?.split('@')[0] || 'JC Member';
    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      name: displayName,
      ttl: TOKEN_TTL,
      metadata: JSON.stringify({ role })
    });

    token.addGrant({
      roomJoin: true,
      room: roomName,
      canSubscribe: true,
      canPublish: role === 'host' || role === 'guest',
      canPublishData: true
    });

    const jwt = await token.toJwt();
    return reply(res, 200, { success: true, token: jwt, url: livekitUrl });
  } catch (error) {
    console.error('JC LiveKit token error:', error.message || error);
    return reply(res, 500, {
      success: false,
      error: 'Could not create LIVE connection: ' + (error.message || 'Server error.')
    });
  }
};
