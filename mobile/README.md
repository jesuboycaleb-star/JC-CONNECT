
# JC CONNECT Mobile App

JC CONNECT uses Capacitor to package the existing member app for Android and iOS.

## App identity

- App name: JC CONNECT
- Package ID: com.jcconnect.app
- Framework: Capacitor 8
- Web source: The root app.html member application
- Backend: Existing JC CONNECT Firebase and connected services

## Important project structure

The mobile project lives inside the `mobile/` folder.

Do not replace the root package.json. The root package belongs to the existing JC CONNECT backend.

The public website remains in the root index.html. The mobile app uses app.html instead.

## Requirements

- Node.js 22 or later
- npm
- Android Studio for Android builds
- macOS and Xcode for iOS builds

## Install dependencies

From the mobile directory, run:

    npm install

## Prepare the mobile app

Run:

    npm run prepare:web

This creates the www directory and copies the member app and its required PWA files.

## Add native platforms

Run these commands from the mobile directory:

    npx cap add android

For iOS, on a Mac:

    npx cap add ios

## Synchronize native projects

Run:

    npm run cap:sync

## Open Android Studio

    npm run cap:open:android

## Open Xcode

    npm run cap:open:ios

## Important notes

- Do not publish until the Android and iOS builds have been tested.
- Keep Firebase authentication and existing backend configuration intact.
- Do not expose secret API keys in the mobile app.
- Test login, registration, profile, chat, livestream, gifts, wallet, and notifications.
- Verify camera, microphone, notification, and file permissions.
- The public website and mobile app must remain separate experiences.
- The mobile app must not display the public website welcome page.
- 
