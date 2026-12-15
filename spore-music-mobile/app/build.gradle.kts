plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.google.devtools.ksp")
}

// Where the release signing key is, if the environment (or -PstoreFile) says.
val releaseStoreFile: String? = System.getenv("STORE_FILE")
    ?: (project.findProperty("storeFile") as String?)

android {
    namespace = "dev.mushroomhollow.music"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.mushroomhollow.music"
        minSdk = 26
        targetSdk = 35
        versionCode = 63
        // VERSION at the repository root is the one version number: the APK's
        // name, what the app reports and what its server reports all follow it.
        //
        // versionCode stays a counter bumped by scripts/release.sh rather than
        // being derived from the version: `major*10000 + minor*100 + patch`
        // would move it *backwards* from the 35 already installed here, and
        // Android refuses to install a lower versionCode over one.
        versionName = rootProject.file("../VERSION").let { if (it.exists()) it.readText().trim() else "0.0.0" }
    }

    // ── Release signing ────────────────────────────────────────────
    // A release APK has to be signed with a key that belongs to whoever is
    // distributing it: only that key can ever update the app, and a key that
    // ships with the source is a key everybody has. Nothing is committed here —
    // these come from the environment (or -P properties):
    //
    //   STORE_FILE=/path/to/release.jks STORE_PASSWORD=… \
    //   KEY_ALIAS=… KEY_PASSWORD=… ./gradlew assembleRelease
    //
    // See docs/BUILD-APK.md. Debug builds keep the auto-generated debug key.
    signingConfigs {
        create("release") {
            if (!releaseStoreFile.isNullOrBlank()) {
                storeFile = file(releaseStoreFile)
                storePassword = System.getenv("STORE_PASSWORD")
                    ?: (project.findProperty("storePassword") as String?)
                keyAlias = System.getenv("KEY_ALIAS")
                    ?: (project.findProperty("keyAlias") as String?)
                keyPassword = System.getenv("KEY_PASSWORD")
                    ?: (project.findProperty("keyPassword") as String?)
            }
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildTypes {
        release {
            signingConfig = if (!releaseStoreFile.isNullOrBlank()) signingConfigs.getByName("release") else null
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // A placeholder, not a real address: the app asks for its server
            // (Settings → Server URL) and remembers it. Point the build at a
            // known host when you want it pre-filled:
            //   ./gradlew assembleRelease -PAPI_BASE_URL=https://music.example.com
            buildConfigField("String", "API_BASE_URL", "\"${project.findProperty("API_BASE_URL") ?: "http://localhost:4071"}\"")
        }
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
            buildConfigField("String", "API_BASE_URL", "\"${project.findProperty("API_BASE_URL") ?: "http://localhost:3071"}\"")
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // Compose BOM
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)

    // Core
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")

    // Compose
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.animation:animation")

    // Navigation
    implementation("androidx.navigation:navigation-compose:2.8.5")

    // Networking – Ktor
    val ktorVersion = "3.0.3"
    implementation("io.ktor:ktor-client-core:$ktorVersion")
    implementation("io.ktor:ktor-client-okhttp:$ktorVersion")
    implementation("io.ktor:ktor-client-content-negotiation:$ktorVersion")
    implementation("io.ktor:ktor-serialization-kotlinx-json:$ktorVersion")
    implementation("io.ktor:ktor-client-logging:$ktorVersion")

    // Serialization
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")

    // Image loading
    implementation("io.coil-kt:coil-compose:2.7.0")

    // Media3 / ExoPlayer
    val media3Version = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-session:$media3Version")
    implementation("androidx.media3:media3-cast:$media3Version")

    // AndroidX Media (for MediaBrowserServiceCompat / Android Auto)
    implementation("androidx.media:media:1.7.0")

    // Android Auto / Car
    implementation("androidx.car.app:app:1.7.0")
    implementation("androidx.car.app:app-projected:1.7.0")

    // Room (local cache)
    val roomVersion = "2.6.1"
    implementation("androidx.room:room-runtime:$roomVersion")
    implementation("androidx.room:room-ktx:$roomVersion")
    ksp("androidx.room:room-compiler:$roomVersion")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // DataStore (preferences)
    implementation("androidx.datastore:datastore-preferences:1.1.1")

    // Debug tooling
    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

// A release build without a key would produce an unsigned APK that installs
// nowhere. Fail with the four variables to set instead.
tasks.matching { it.name == "assembleRelease" || it.name == "bundleRelease" }.configureEach {
    doFirst {
        if (releaseStoreFile.isNullOrBlank()) {
            throw GradleException(
                "Set STORE_FILE, STORE_PASSWORD, KEY_ALIAS and KEY_PASSWORD " +
                    "(see docs/BUILD-APK.md): a release APK has to be signed with your own key."
            )
        }
    }
}
