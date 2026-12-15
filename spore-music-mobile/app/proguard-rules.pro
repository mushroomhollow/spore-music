# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in app/build.gradle.kts.

# Keep serialization models
-keepclassmembers class kotlinx.serialization.json.** { *; }
-keepclassmembers class dev.mushroomhollow.music.data.model.** { *; }

# Keep Ktor
-keep class io.ktor.** { *; }
-dontwarn io.ktor.**

# Keep Media3
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

# Keep Coil
-keep class coil.** { *; }
-dontwarn coil.**

# Keep OkHttp
-keep class okhttp3.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
