
'use strict';

const admin = require('firebase-admin');
const { AccessToken } = require('livekit-server-sdk');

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

module.exports = async function handler(req, res) {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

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
        error: 'JC CONNECT sign-in is required.'
      });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);

    const roomName = String(req.body?.roomName || '').trim();
    const role = String(req.body?.role || '').trim().toLowerCase();

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid LIVE room name.'
      });
    }

    if (!['host', 'viewer', 'guest'].includes(role)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid LIVE participant role.'
      });
    }

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !livekitUrl ||
        !/^wss:\/\//i.test(livekitUrl)) {
      return reply(res, 500, {
        success: false,
        error: 'LiveKit server configuration is missing or invalid.'
      });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(roomName);
    const sessionSnap = await sessionRef.get();

    if (!sessionSnap.exists) {
      return reply(res, 404, {
        success: false,
        error: 'LIVE session was not found.'
      });
    }

    const session = sessionSnap.data() || {};

    if (session.roomName !== roomName) {
      return reply(res, 409, {
        success: false,
        error: 'LIVE room does not match its session.'
      });
    }

    if (role === 'host') {
      if (session.hostId !== decoded.uid) {
        return reply(res, 403, {
          success: false,
          error: 'Only the session owner can broadcast.'
        });
      }

      if (!['starting', 'live', 'reconnecting'].includes(session.status)) {
        return reply(res, 409, {
          success: false,
          error: 'This LIVE session cannot be started.'
        });
      }
    }

    if (role === 'viewer') {
      if (session.status !== 'live') {
        return reply(res, 409, {
          success: false,
          error: 'This creator is not currently live.'
        });
      }

      if (session.hostId === decoded.uid) {
        return reply(res, 403, {
          success: false,
          error: 'The host cannot join as a viewer.'
        });
      }
    }

    if (role === 'guest') {
      if (session.status !== 'live' || session.hostId === decoded.uid) {
        return reply(res, 403, {
          success: false,
          error: 'You are not authorized to join as a LIVE guest.'
        });
      }

      const inviteSnap = await sessionRef
        .collection('guestInvites')
        .doc(decoded.uid)
        .get();

      if (!inviteSnap.exists ||
          inviteSnap.data()?.status !== 'accepted') {
        return reply(res, 403, {
          success: false,
          error: 'Accept the host invitation before joining as a guest.'
        });
      }
    }

    const identity = decoded.uid;
    const displayName =
      decoded.name ||
      decoded.email?.split('@')[0] ||
      'JC Member';

    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      name: displayName,
      ttl: '2h',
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

    return reply(res, 200, {
      success: true,
      token: jwt,
      url: livekitUrl
    });

  } catch (error) {
    console.error('JC LiveKit token error:', error.message || error);

    return reply(res, 500, {
      success: false,
      error: 'Could not create LIVE connection: ' +
        (error.message || 'Server error.')
    });
  }
};
