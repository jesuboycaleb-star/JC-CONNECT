JC CONNECT — Conversation Chat Settings Update

Upload both files to the Cloudflare Pages project root:
- app.html (member app; no public welcome page)
- index.html (public website; retains welcome page)

The separate “Message settings / Send with Enter” popup has been removed. Chat Settings is now attached to the individual conversation header and contains Search messages, Block member, Disappearing messages, Mute notifications, Clear chat, Report member, and Chat theme.

Important backend limitations: Block and mute are currently saved per-device; clear chat clears the current device view only; disappearing timer saves to the chat document and marks new messages with an expiry timestamp, but scheduled server-side deletion still needs a trusted cleanup job; report writes to the reports collection and requires an appropriate Firestore rule. These backend behaviours must be verified against your deployed Firestore rules before treating them as fully enforced.

The existing Firebase message queue is retained. JavaScript syntax and ZIP integrity should be checked after upload; this package does not represent a live Firebase/two-account test or a Cloudflare deployment.
