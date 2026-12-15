'use strict';

const admin = require('firebase-admin');
const { RoomServiceClient } = require('livekit-server-sdk');

const APP_ORIGIN = 'https://jc-connect.pages.dev';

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
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return reply(res, 405, { success: false, error: 'Method not allowed. Use POST.' });
  }
  if ((req.headers.origin || '') !== APP_ORIGIN) {
    return reply(res, 403, { success: false, error: 'Origin not allowed.' });
  }

  try {
    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return reply(res, 401, { success: false, error: 'Firebase sign-in is required.' });

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const roomName = String(req.body?.roomName || '').trim();

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      return reply(res, 400, { success: false, error: 'Invalid livestream room name.' });
    }

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !livekitUrl || !/^wss:\/\//i.test(livekitUrl)) {
      return reply(res, 500, { success: false, error: 'LiveKit server configuration is missing or invalid.' });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(roomName);
    const sessionSnap = await sessionRef.get();
    if (!sessionSnap.exists) {
      // A missing session means there is no active session document to authorize.
      return reply(res, 404, { success: false, error: 'Livestream session was not found.' });
    }
    const session = sessionSnap.data() || {};
    if (session.roomName !== roomName) {
      return reply(res, 409, { success: false, error: 'Livestream room does not match its session.' });
    }
    if (session.hostId !== decoded.uid) {
      return reply(res, 403, { success: false, error: 'Only the livestream host can end this live.' });
    }

    if (session.status === 'ended') {
      return reply(res, 200, { success: true, alreadyEnded: true, roomName });
    }
    if (!['starting', 'live', 'reconnecting'].includes(session.status)) {
      return reply(res, 409, { success: false, error: 'This livestream is not in an endable state.' });
    }

    // LiveKit's RoomServiceClient expects an HTTPS host URL, not the WSS client URL.
    const livekitHost = livekitUrl.replace(/^wss:/i, 'https:').replace(/\/+$/, '');
    const roomService = new RoomServiceClient(livekitHost, apiKey, apiSecret);

    // Make termination safe to retry: deleting a room that is already absent is success.
    const rooms = await roomService.listRooms([roomName]);
    if (rooms.some(room => room.name === roomName)) {
      await roomService.deleteRoom(roomName);
    }

    // Mark the session ended only after LiveKit confirms the room is gone (or absent).
    await sessionRef.set({
      status: 'ended',
      endedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      heartbeatAt: null,
      reconnectDeadline: null,
      viewerCount: 0,
      endedReason: 'host_ended'
    }, { merge: true });

    return reply(res, 200, { success: true, roomName, ended: true });
  } catch (error) {
    console.error('JC LiveKit end-room error:', error.message || error);
    const message = error.message || 'The livestream could not be ended on the server.';
    const status = /token|authentication|credential/i.test(message) ? 401 : 500;
    return reply(res, status, { success: false, error: message });
  }
};
