# Shizuku Android R8 / ProGuard rules
# Scoped strictly to dependencies used by apps/android:
# OkHttp, kotlinx.serialization, Room, WorkManager, Coil 3 (GIF), and ML Kit Chinese OCR.

# kotlinx.serialization (R8 full mode safe)
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-if @kotlinx.serialization.Serializable class **
-keepclassmembers class <1> {
    static <1>$Companion Companion;
}
-keepclassmembers class * {
    @kotlinx.serialization.SerialName <fields>;
}
-keep,includedescriptorclasses class app.shizuku.gallery.**$$serializer { *; }
-keepclassmembers class app.shizuku.gallery.** {
    *** Companion;
}
-keepclasseswithmembers class app.shizuku.gallery.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp & Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# Room & WorkManager
-keep class * extends androidx.room.RoomDatabase {
    <init>();
}
-keep @androidx.room.Entity class *
-dontwarn androidx.room.paging.**
-keepclassmembers class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Coil 3 (Compose, OkHttp network fetcher, and GIF AnimatedImageDecoder)
-dontwarn coil3.**
-keep class coil3.gif.AnimatedImageDecoder { *; }
-keep class coil3.gif.AnimatedImageDecoder$Factory { *; }
-keep class * implements coil3.util.DecoderServiceLoaderTarget {
    <init>();
}
-keep class * implements coil3.util.FetcherServiceLoaderTarget {
    <init>();
}

# ThemeMode and PrintVariant enum stability under R8 full mode
-keep enum app.shizuku.gallery.core.config.ThemeMode { *; }
-keep enum app.shizuku.gallery.ui.gallery.PrintVariant { *; }

# ML Kit unbundled Chinese text recognition dynamic module
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**
-keep class com.google.mlkit.vision.common.** { *; }
-keep class com.google.mlkit.vision.text.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_** { *; }
# MlKitInitProvider finds its component registrars by the names in the manifest's meta-data, which R8 under AGP 9
# no longer keeps on its own: without them the text recognizer's dependencies go missing and the app dies on launch.
-keep class * implements com.google.firebase.components.ComponentRegistrar { *; }
-keep class com.google.mlkit.common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
