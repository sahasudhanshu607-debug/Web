# JARVIS X for Android — staged foundation

This directory is a native Kotlin + Jetpack Compose Android application. It is an early, honest first stage of the requested assistant—not a finished general-purpose AI agent. Features without a real platform/runtime integration are labelled unavailable in the app; no simulated AI answers or cloud calls are made.

## Open and build

1. Install Android Studio with JDK 17 and Android SDK Platform 35 (or use Gradle 8.9+ with JDK 17).
2. Open this `android/` directory as a project in Android Studio and let Gradle sync. The Android Gradle Plugin and libraries are resolved from Google's Maven repository / Maven Central.
3. Run the `app` configuration on an Android 8.0+ device/emulator.
4. Command-line debug APK: `gradle :app:assembleDebug` (from `android/`, after installing Gradle). Output: `app/build/outputs/apk/debug/app-debug.apk`.
5. Release APK: configure a signing key in Android Studio's **Build > Generate Signed Bundle / APK**. Do not commit signing credentials.
6. A successful GitHub **Android build** run also publishes an unsigned debug APK artifact named `JARVIS-X-debug-apk` for seven days. Download it from the run's **Artifacts** section. It is a debug build, not a Play Store release.

There is no Gradle wrapper checked in yet. Android SDK/Gradle are not installed in the authoring environment for this change, so a Gradle/Android emulator build could not be executed here. Dependency resolution, SDK compatibility and device OEM behaviour must be verified in Android Studio before distribution.

## Project layout

```text
android/
  settings.gradle.kts, build.gradle.kts, gradle.properties
  app/
    build.gradle.kts
    src/main/AndroidManifest.xml
    src/main/java/ai/jarvisx/
      MainActivity.kt                 Compose dashboard and navigation
      device/DeviceMonitor.kt         Android system resource readings
      data/MemoryDatabase.kt          Room + SQLCipher + encrypted key
      scam/NumberFormatHeuristic.kt   Clearly limited local number-format signals
      notifications/JarvisNotificationListener.kt  Opt-in, passive placeholder
    src/test/                         Local heuristic unit tests
    src/androidTest/                  Compose smoke test
```

## Implemented in this stage

- Native Compose interface with Home, AI Chat, Voice, Phone, Scam Guard, Models, Device, Memory and Settings sections.
- Live system RAM, data-partition storage, ABI/board details, battery percent/temperature, and process CPU-time/PSS estimates using Android APIs. General GPU utilization is not exposed to ordinary Android apps and is reported unavailable.
- Android speech-recognition activity (explicit, user-started), selectable English (India), Hindi (India), Bengali (India), and device text-to-speech when an engine is installed. Recognition-provider privacy/availability remains device-dependent; there is no always-on microphone.
- Explicit Android handoffs for app selection, display/sound settings, alarm setup, SMS drafting, document picking, and notification-access settings. No SMS is sent by the app.
- Notes and to-dos in Room, encrypted with SQLCipher; the database passphrase is held in AndroidX EncryptedSharedPreferences backed by Android Keystore. Clear/delete controls are provided.
- A local-only, format-only phone-number heuristic. It is not a trusted caller source, spam classifier, incoming call detector, or call-blocking feature.
- A notification-listener service declaration that does no notification-content work. Android must explicitly grant access first.

## Not implemented (do not treat as available)

- Local LLM inference, GGUF/llama.cpp, model downloads/deletion, quantization selection, adaptive model sizing, or GPU inference.
- AI chat answers, task planning, multi-step execution, AI memory recall, or cloud fallback.
- Automatic call detection, trusted caller identification, live risk warnings, call screening/answering, or automatic blocking.
- Accessibility automation, general setting mutation, media controls, broad file indexing/search, notification reading, background reminders/WorkManager, or sending messages.
- Human-reviewed security audit or guarantee against data recovery after deletion. SQLCipher encrypts the database at rest; ordinary row deletion is not a certified forensic-erasure mechanism.

## Staged implementation and checks

1. **Foundation / this commit:** Compose shell, live Android telemetry, explicit API handoffs, encrypted user notes/tasks, and honest unavailable states.
2. **Local inference:** Select and integrate a maintained Android-compatible llama.cpp runtime; add model licence/source verification, download integrity checks, storage controls, model sizing by available memory, cancellation, and offline tests. Do not enable cloud fallback without a separate opt-in.
3. **Personal workflows:** Add Room-backed reminders with WorkManager/AlarmManager as appropriate, confirmation gates, and focused document-picker access.
4. **Telephony / notifications:** Validate Android role/permission and OEM requirements, trusted data provenance, non-invasive screening and explicit consent before implementing any call features. Never access OTPs or secrets.

Before each stage is merged, run:

```sh
cd android
gradle :app:testDebugUnitTest
gradle :app:connectedDebugAndroidTest
gradle :app:assembleDebug
```

The instrumentation smoke test verifies that the main screen does not imply an AI model is installed. `NumberFormatHeuristicTest` verifies its limited score behaviour. Manual device checks should include a device without speech services, TTS unavailable, Android notification access disabled/enabled, no internet, storage pressure, varying battery states and process recreation. Do not claim an integration is working until these checks pass on supported devices.
