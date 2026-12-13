
'use strict';

const admin = require('firebase-admin');
const { AccessToken } = require('livekit-server-sdk');

// JC CONNECT trusted frontend
const ALLOWED_ORIGINS = new Set([
  'https://jc-connect.pages.dev'
]);

function applyCors(req, res) {
  const origin = req.headers.origin;

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
}

function getFirebaseAdmin() {
  if (admin.apps.length) return admin;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;

  if (!raw) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is missing');
  }

  const serviceAccount = JSON.parse(raw);

  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: serviceAccount.private_key.replace(/\\n/g, '\n')
    })
  });

  return admin;
}

function reply(res, status, data) {
  return res.status(status).json(data);
}

module.exports = async function handler(req, res) {
  applyCors(req, res);

  // Handle browser CORS preflight
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');

    return reply(res, 405, {
      success: false,
      error: 'Method not allowed'
    });
  }

  try {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !livekitUrl) {
      return reply(res, 500, {
        success: false,
        error: 'LiveKit environment variables are missing'
      });
    }

    if (!/^wss:\/\//i.test(livekitUrl)) {
      return reply(res, 500, {
        success: false,
        error: 'Invalid LiveKit URL'
      });
    }

    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return reply(res, 401, {
        success: false,
        error: 'Firebase authentication required'
      });
    }

    const firebase = getFirebaseAdmin();
    const decoded = await firebase.auth().verifyIdToken(match[1]);
    const uid = decoded.uid;

    const body = req.body || {};

    const roomName = typeof body.roomName === 'string'
      ? body.roomName.trim()
      : '';

    const role = typeof body.role === 'string'
      ? body.role.trim().toLowerCase()
      : '';

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid room name'
      });
    }

    if (!['host', 'guest', 'viewer'].includes(role)) {
      return reply(res, 400, {
        success: false,
        error: 'Invalid livestream role'
      });
    }

    const db = firebase.firestore();
    const sessionRef = db.collection('liveSessions').doc(roomName);
    const sessionSnap = await sessionRef.get();

    if (!sessionSnap.exists) {
      return reply(res, 404, {
        success: false,
        error: 'Livestream not found'
      });
    }

    const session = sessionSnap.data() || {};

    if (
      session.roomName !== roomName ||
      !['starting', 'live'].includes(session.status)
    ) {
      return reply(res, 403, {
        success: false,
        error: 'Livestream is not active'
      });
    }

    let canPublish = false;

    if (role === 'host') {
      if (session.hostId !== uid) {
        return reply(res, 403, {
          success: false,
          error: 'Only the host can broadcast'
        });
      }

      canPublish = true;
    }

    if (role === 'guest') {
      const [invite, request, control] = await Promise.all([
        sessionRef.collection('guestInvites').doc(uid).get(),
        sessionRef.collection('joinRequests').doc(uid).get(),
        sessionRef.collection('guestControls').doc(uid).get()
      ]);

      const invited =
        invite.exists && invite.data().status === 'accepted';

      const approved =
        request.exists && request.data().status === 'approved';

      if (control.exists && control.data().action === 'remove') {
        return reply(res, 403, {
          success: false,
          error: 'Host removed you from this livestream'
        });
      }

      if (!invited && !approved) {
        return reply(res, 403, {
          success: false,
          error: 'Guest access has not been approved'
        });
      }

      canPublish = true;
    }

    const token = new AccessToken(apiKey, apiSecret, {
      identity: uid,
      ttl: 3600
    });

    token.addGrant({
      roomJoin: true,
      room: roomName,
      canSubscribe: true,
      canPublish: canPublish,
      canPublishData: canPublish
    });

    const jwt = await token.toJwt();

    return reply(res, 200, {
      success: true,
      token: jwt,
      url: livekitUrl,
      roomName: roomName,
      role: role
    });

  } catch (error) {
    console.error(
      'LiveKit token error:',
      error.message || 'Unknown error'
    );

    return reply(res, 500, {
      success: false,
      error: 'Unable to create livestream token'
    });
  }
};
      
