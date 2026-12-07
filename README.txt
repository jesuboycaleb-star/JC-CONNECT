JC CONNECT WALLET — CLOUDFLARE PAGES FUNCTIONS

This package adds the Pages Functions backend expected by the updated JC CONNECT HTML.
It does not alter Firestore data or delete the old Vercel handlers.

FILES TO UPLOAD TO THE ROOT OF THE EXISTING GITHUB REPOSITORY (main):
  functions/api/wallet/_shared.js
  functions/api/wallet/init.js
  functions/api/wallet/fund.js
  functions/api/wallet/verify.js
  functions/api/wallet/gift.js

IMPORTANT CLOUDFLARE SETTINGS
In Cloudflare Dashboard > Workers & Pages > jc-connect > Settings > Variables and Secrets,
add these as encrypted secrets (not plain text variables):
  FIREBASE_API_KEY          Firebase Web API key for project jc-social-app
  FIREBASE_SERVICE_ACCOUNT  Full Firebase service-account JSON (or base64-encoded JSON)
  PAYSTACK_SECRET_KEY       Paystack SECRET key (test key first)

Add this variable if it is not inferred from the service-account JSON:
  FIREBASE_PROJECT_ID       jc-social-app

Do not put any secret in index.html, GitHub source, or a public message/chat.
Never share the service-account JSON or Paystack secret with anyone.

DEPLOY
1. Keep the old api/wallet files and vercel.json. Do not delete them yet.
2. Upload the five files above, preserving the exact folder structure, to the root of the GitHub repo.
3. Commit to main and wait for the Cloudflare Pages deployment to finish.
4. Add the secrets above in Cloudflare Pages settings, then trigger a new deployment if Cloudflare asks for it.
5. Test these URLs in a browser: /api/wallet/init, /api/wallet/fund, /api/wallet/verify, /api/wallet/gift. A GET request should respond with JSON "Method not allowed" (405), not a Cloudflare 404. This does not mean payment is ready; POST requests require Firebase authentication.
6. Test wallet initialization, balance loading, Paystack TEST payment, server verification/credit, gift sending, and gift history before switching to Paystack live keys.

SECURITY / BEHAVIOUR
- Only the exact production app origin is accepted.
- Firebase ID tokens are checked server-side.
- Firestore is accessed with the Firebase service account.
- Existing wallet documents are never overwritten by init.
- Paystack verification checks amount, currency, UID and metadata before crediting.
- Payment ledger writes and balance updates use a Firestore atomic commit with create-only ledger protection.
- Gift transfers preserve the existing gift catalogue and Firestore document schema.

NOTE
Cloudflare Pages Functions are activated by the /functions directory at the project root.
If the project is configured with a custom _worker.js advanced-mode entrypoint, do not mix the two deployment modes; review the Pages build configuration first.
