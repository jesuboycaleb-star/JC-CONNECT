'use strict';
const admin = require('firebase-admin');
const crypto = require('crypto');
const ALLOWED_ORIGINS = new Set(['https://jc-connect.pages.dev']);
function cors(req,res){const origin=req.headers.origin;if(origin&&ALLOWED_ORIGINS.has(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');}
function firebaseAdmin(){if(admin.apps.length)return admin;const raw=process.env.FIREBASE_SERVICE_ACCOUNT;if(!raw)throw new Error('FIREBASE_SERVICE_ACCOUNT is missing');const sa=JSON.parse(raw);admin.initializeApp({credential:admin.credential.cert({projectId:sa.project_id,clientEmail:sa.client_email,privateKey:sa.private_key.replace(/\\n/g,'\n')})});return admin;}
module.exports=async function(req,res){
 cors(req,res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({success:false,error:'Method not allowed'});
 try{
  const match=(req.headers.authorization||'').match(/^Bearer\s+(.+)$/i);if(!match)return res.status(401).json({success:false,error:'Firebase sign-in required'});
  const fb=firebaseAdmin(),decoded=await fb.auth().verifyIdToken(match[1]),uid=decoded.uid;
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const token=typeof body.token==='string'?body.token.trim():'';
  const platform=['web','android'].includes(body.platform)?body.platform:'web';
  if(token.length<80||token.length>4096)return res.status(400).json({success:false,error:'Invalid device token'});
  const tokenId=crypto.createHash('sha256').update(token).digest('hex');
  await fb.firestore().collection('User').doc(uid).collection('pushTokens').doc(tokenId).set({
    token,platform,userAgent:String(body.userAgent||'').slice(0,300),updatedAt:fb.firestore.FieldValue.serverTimestamp(),active:true
  },{merge:true});
  return res.status(200).json({success:true,registered:true,platform});
 }catch(error){console.error('JC push registration:',error.message);return res.status(500).json({success:false,error:'Could not register this device for notifications'});}
};
