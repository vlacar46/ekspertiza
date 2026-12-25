# Ekspertiza Camera — Android 1.0.0

Kotlin/Jetpack Compose application (`com.ekspertizacamera.poc`, `versionName 1.0.0`,
`versionCode 2`). CameraX captures an original JPEG of at most 12 MP without recompression;
the app stores the original and metadata locally and uploads chunks over pinned HTTPS + mTLS to
the Windows Bridge. No cloud services or accounts are used.

## Toolchain

Validated during development with:

- JDK 23.0.2 (JDK 17+ required by Gradle/AGP)
- Android SDK platform 35, build-tools 35.0.0, minSdk 26, target/compileSdk 35
- Gradle wrapper 8.10.2, Android Gradle Plugin 8.7.3, Kotlin 2.0.21

Create a local `local.properties` (ignored by Git) pointing to your SDK, for example
`sdk.dir=<path-to-Android-Sdk>`, or set `ANDROID_HOME`.

## Build and test

```powershell
Push-Location camera/android
# Example only: point JAVA_HOME at your installed JDK 17+.
$env:JAVA_HOME = "<path-to-JDK>"
$env:ANDROID_HOME = "<path-to-Android-Sdk>"
& .\gradlew.bat testDebugUnitTest lintDebug assembleDebug --no-daemon
& .\gradlew.bat assembleRelease --no-daemon
Pop-Location
```

Outputs are written under `android/app/build/outputs/apk/` (ignored by Git). The release variant
has no signing config in this source tree and produces an unsigned APK. See
[`../packaging/SIGNING-README.txt`](../packaging/SIGNING-README.txt) and
[`../packaging/sign-release-apk.ps1`](../packaging/sign-release-apk.ps1) for signing with a
keystore kept outside the repository. Never place a keystore, private key, `local.properties`,
build output, APK or test database in Git.

The Android application was not modified for the v5.2.0 integration: it remains version 1.0.0
and uses the existing Bridge protocol.
