# JC CONNECT — AdMob Android integration (Stage 1)

This patch prepares the generated Capacitor Android project for the Google Mobile Ads SDK.

## Files to add/replace on `main`

1. Replace `mobile/package.json`.
2. Add `mobile/admob-config.json`.
3. Add `mobile/scripts/configure-android-admob.mjs`.
4. Replace `.github/workflows/build-android.yml`.

Do not replace `app.html` with this patch. The member app entry point remains `app.html`; the public website landing page remains separate.

## IDs configured

- Android AdMob App ID: `ca-app-pub-6505367663565009~6522561063`
- Native ad unit ID reserved for the feed placement stage: `ca-app-pub-6505367663565009/7738430656`

The App ID is added to the generated Android manifest and Android string resources. The native ad unit is recorded for the next stage; this patch does not yet insert visible native ads into the Home feed.

## Build

The GitHub Actions workflow installs the Capacitor 8-compatible `@capacitor-community/admob` plugin, generates/synchronizes Android, configures the App ID, and builds a debug APK.

## Important status

This is SDK/configuration groundwork, not a completed ad-serving release. The next stage must bundle the plugin's JavaScript API into the member app, request UMP consent, initialize AdMob, and place native feed slots with stable keys. Use Google's test ads during development. Do not expect live ads while the AdMob console still says the app requires review / limited ad serving.

Never put ads over livestream video, private chats, voice/video calls, or gift animations.
