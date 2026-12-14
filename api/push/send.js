'use strict';
const admin = require('firebase-admin');
const ALLOWED_ORIGINS = new Set(['https://jc-connect.pages.dev']);
function cors(req,res){const origin=req.headers.origin;if(origin&&ALLOWED_ORIGINS.has(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');}
function firebaseAdmin(){if(admin.apps.length)return admin;const raw=process.env.FIREBASE_SERVICE_ACCOUNT;if(!raw)throw new Error('FIREBASE_SERVICE_ACCOUNT is missing');const sa=JSON.parse(raw);admin.initializeApp({credential:admin.credential.cert({projectId:sa.project_id,clientEmail:sa.client_email,privateKey:sa.private_key.replace(/\\n/g,'\n')})});return admin;}
module.exports=async function(req,res){
 cors(req,res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({success:false,error:'Method not allowed'});
 try{
  const match=(req.headers.authorization||'').match(/^Bearer\s+(.+)$/i);if(!match)return res.status(401).json({success:false,error:'Firebase sign-in required'});
  const fb=firebaseAdmin(),decoded=await fb.auth().verifyIdToken(match[1]),uid=decoded.uid;
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const recipientUid=String(body.recipientUid||''),notificationId=String(body.notificationId||'');
  if(!/^[A-Za-z0-9_-]{10,160}$/.test(recipientUid)||!notificationId||notificationId.length>180||recipientUid===uid)return res.status(400).json({success:false,error:'Invalid notification destination'});
  const db=fb.firestore(),noticeRef=db.collection('User').doc(recipientUid).collection('notifications').doc(notificationId);
  const noticeSnap=await noticeRef.get();if(!noticeSnap.exists)return res.status(404).json({success:false,error:'Notification record not found'});
  const n=noticeSnap.data()||{};if((n.fromUid||n.senderId)!==uid)return res.status(403).json({success:false,error:'You cannot send this notification'});
  const type=String(n.type||'notification');
  const title=String(n.fromName||n.hostName||n.displayName||'JC CONNECT').slice(0,80);
  const bodyText=String(n.text||n.message||'You have a new notification.').slice(0,180);
  let url='./';
  if(type==='live_started' && n.roomName)url='./?jcLive='+encodeURIComponent(String(n.roomName));
  else if(n.chatId)url='./?chat='+encodeURIComponent(String(n.chatId));
  else if(n.postId)url='./?post='+encodeURIComponent(String(n.postId));
  const tokenDocs=await db.collection('User').doc(recipientUid).collection('pushTokens').where('active','==',true).get();
  const tokens=tokenDocs.docs.map(d=>({ref:d.ref,token:d.data().token})).filter(x=>typeof x.token==='string'&&x.token.length>60);
  if(!tokens.length)return res.status(200).json({success:true,sent:0,reason:'No registered devices'});
  const message={notification:{title:'JC CONNECT · '+title,body:bodyText},data:{type,notificationId,fromUid:uid,roomName:String(n.roomName||''),chatId:String(n.chatId||''),postId:String(n.postId||''),url},tokens:tokens.map(x=>x.token),webpush:{fcmOptions:{link:new URL(url,'https://jc-connect.pages.dev/').href},notification:{icon:'https://jc-connect.pages.dev/icons/icon-192.png',badge:'https://jc-connect.pages.dev/icons/icon-192.png'}}};
  const result=await fb.messaging().sendEachForMulticast(message);
  const removals=[];
  result.responses.forEach((r,i)=>{if(!r.success&&['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(r.error?.code))removals.push(tokens[i].ref.delete());});
  if(removals.length)await Promise.allSettled(removals);
  return res.status(200).json({success:true,sent:result.successCount,failed:result.failureCount});
 }catch(error){console.error('JC push send:',error.message);return res.status(500).json({success:false,error:'Push delivery failed'});}
};
