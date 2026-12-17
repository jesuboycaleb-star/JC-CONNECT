# JC CONNECT Mobile Foundation

This folder is the Capacitor foundation for the JC CONNECT Android and iOS apps.

- App ID: `com.jcconnect.app`
- App name: `JC CONNECT`
- The native app loads the member experience from the repository's root `app.html`.
- The public website `index.html` is intentionally kept separate and is not bundled as the app's home page.
- The root backend `package.json` is not replaced or modified by this mobile project.

## Requirements

- Node.js 22+
- Android Studio and Android SDK for Android builds
- macOS with Xcode for iOS builds

## Initial setup

Run these commands from this `mobile` directory after it has been added to the repository:

```bash
npm install
npm run prepare:web
npx cap add android
npx cap add ios
npx cap sync
```

Only run `npx cap add android` or `npx cap add ios` once per platform. If the native platform folder already exists, use `npx cap sync` after updating web assets or dependencies.

## Open native projects

```bash
npx cap open android
npx cap open ios
```

iOS project generation and App Store builds require macOS and Xcode.

## Before store release

Test Firebase email/password and Google sign-in. Native Google sign-in may require a native OAuth flow/plugin and matching Firebase configuration. Verify camera, microphone, notifications, uploads, livestream, calls, external links, payment checkout, and deep links on real devices. Do not place server secrets in the mobile app.

A successful scaffold or sync does not mean the app is store-ready. Build and sign the Android App Bundle for Google Play; confirm Palmstore's current APK/AAB requirements; archive and submit the iOS app through App Store Connect for Apple review.
