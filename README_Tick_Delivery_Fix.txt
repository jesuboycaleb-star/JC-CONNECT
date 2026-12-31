JC CONNECT — TICK DELIVERY FIX

Files:
- JC_CONNECT_Tick_Delivery_Fix.html: updated full HTML file.

What changed:
1. Delivery tick presence listeners now read PublicProfiles/{memberId}, which signed-in members are permitted to read, instead of User/{memberId}, which is private to its owner.
2. Login and the 60-second online heartbeat now update safe presence fields in both the owner's private User document and their PublicProfiles document.
3. Sign-out/page-hide now mark the public presence offline as well.

Firestore rules:
Your supplied PublicProfiles rule already allows the owner to update isOnline, onlineStatus, lastSeenAt and updatedAt. Your supplied chats/{chatId}/messages rule already allows the sender to update their own message and allows the other chat member to update only receipt fields (deliveredTo, readBy, deliveredAt, readAt). Therefore, no additional tick-specific rule change is required for this fix.

Installation:
1. Back up the current index.html in SPCK.
2. Replace index.html with JC_CONNECT_Tick_Delivery_Fix.html.
3. Publish/deploy the updated HTML to your existing hosting service.
4. Test using two signed-in accounts on two devices: send a message from A to B while B is online. A should show two grey ticks after B's public presence becomes online. Open the chat on B; A should then show two blue ticks.

Important:
- JavaScript syntax check passed for all 62 inline scripts.
- This is not a live two-account Firestore test. Verify the deployed behaviour with two accounts.
