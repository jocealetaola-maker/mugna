# Café POS for Android

This branch holds the Android app for cafe.buhat.co. It is a Trusted Web Activity: it opens the live POS
full screen through Chrome, so the app always shows the newest POS and works offline the same way the website does.

- Pushing to this branch builds an unsigned APK (GitHub Actions) and puts it on the `android-app-build` branch.
- The APK is then signed with the café's own key (kept outside GitHub).
- For full screen without the address bar, `https://cafe.buhat.co/.well-known/assetlinks.json` must list the key's SHA-256 fingerprint.
