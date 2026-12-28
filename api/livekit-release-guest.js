'use strict';

const admin = require('firebase-admin');
const APP_ORIGIN = 'https://jc-connect.pages.dev';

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
      return reply(res, 401, { success: false, error: 'JC CONNECT sign-in is required.' });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const roomName = String(req.body?.roomName || '').trim();
    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      return reply(res, 400, { success: false, error: 'Invalid LIVE room name.' });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(roomName);
    const result = await db.runTransaction(async tx => {
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists) return { status: 404, error: 'LIVE session was not found.' };
      const session = sessionSnap.data() || {};
      if (session.roomName !== roomName) {
        return { status: 409, error: 'LIVE room does not match its session.' };
      }
      if (session.hostId === decoded.uid) {
        return { status: 403, error: 'The host cannot release a guest reservation.' };
      }

      const reservations = session.guestReservations && typeof session.guestReservations === 'object'
        ? { ...session.guestReservations }
        : {};
      const existed = Object.prototype.hasOwnProperty.call(reservations, decoded.uid);
      if (existed) {
        delete reservations[decoded.uid];
        tx.update(sessionRef, { guestReservations: reservations });
      }
      return { status: 200, released: existed };
    });

    if (result.error) return reply(res, result.status, { success: false, error: result.error });
    return reply(res, 200, { success: true, released: result.released });
  } catch (error) {
    console.error('JC Live guest reservation release error:', error.message || error);
    return reply(res, 500, {
      success: false,
      error: 'Could not release LIVE guest reservation: ' + (error.message || 'Server error.')
    });
  }
};
