# Kotlinx Serialization
-keepattributes *Annotation*, InnerClasses, Signature
-dontnote kotlinx.serialization.AnnotationsKt

-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class pe.yapealert.**$$serializer { *; }
-keepclassmembers class pe.yapealert.** {
    *** Companion;
}
-keep class pe.yapealert.core.domain.model.** { *; }
-keep class pe.yapealert.core.network.dto.** { *; }

# Google RE2/J
-keep class com.google.re2j.** { *; }
-dontwarn com.google.re2j.**

# OkHttp & Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# Room & WorkManager & Hilt
-keep class * extends androidx.room.RoomDatabase
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class pe.yapealert.feature.owner.OutboxSyncWorker { *; }

# Firebase Messaging & ML Kit
-dontwarn com.google.firebase.**
-keep class com.google.mlkit.vision.barcode.** { *; }
