# TerraNova Intelligence™ — Android & iOS Mobile Build Guide (Capacitor)

Compile native Android (`.apk` / `.aab`) and iOS (Xcode / `.ipa`) field applications from the TerraNova Intelligence™ codebase.

## Android APK
**Prerequisites:** Node.js 20+, Java 17+, Android Studio / Android SDK
```bash
chmod +x mobile-capacitor/build_android_apk.sh
./mobile-capacitor/build_android_apk.sh
npx cap open android
```

## iOS App (macOS Required)
**Prerequisites:** macOS, Node.js 20+, Xcode 15+, CocoaPods
```bash
chmod +x mobile-capacitor/build_ios_app.sh
./mobile-capacitor/build_ios_app.sh
npx cap open ios
```

## Instant Field Install (No Compilation)
Open your deployed TerraNova URL (Vercel, Render, Railway, Fly.io, or Docker) in Android Chrome/Edge or iOS Safari and tap **Install App** / **Add to Home Screen** for full offline PWA support.
