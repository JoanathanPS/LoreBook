# LoreBook Android app (Capacitor)

The app is a shell that loads https://lorebook.joanathan.in, so web deploys reach it without a rebuild.
Rebuild only for native changes (icon, name, permissions, push).

Build a debug APK (PowerShell):

    cd mobile; npm i; npx cap sync android; cd android
    $env:JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"
    $env:JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:/gtmp"   # fixes "Unable to establish loopback connection"
    .\gradlew.bat assembleDebug

Output: `android/app/build/outputs/apk/debug/app-debug.apk`.

Known gap: Google sign-in (GIS button) does not work inside an Android WebView; use email login until native Google sign-in is added.
