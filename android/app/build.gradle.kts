import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

val localProps = Properties()
val localFile = rootProject.file("local.properties")
if (localFile.exists()) {
    localFile.inputStream().use { localProps.load(it) }
}
// Priority: local.properties > env > default placeholder (must be replaced before release).
val scanBaseUrl: String =
    (localProps.getProperty("scanBaseUrl"))
        ?: System.getenv("SCAN_BASE_URL")
        ?: "https://tu-backend.vercel.app/"
val clerkPublishableKey: String =
    (localProps.getProperty("clerkPublishableKey"))
        ?: System.getenv("CLERK_PUBLISHABLE_KEY")
        ?: "pk_test_replace_me"

// Firebase (notificaciones push) es OPCIONAL: el plugin de Google Services solo se aplica si existe
// app/google-services.json (se descarga de la consola de Firebase y NO se versiona). Sin ese archivo la app
// compila y funciona igual, solo que sin avisos push.
val hasGoogleServices = file("google-services.json").exists()

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("org.jetbrains.kotlin.kapt")
}

android {
    namespace = "pe.com.comparadorprecios"
    compileSdk = 36

    defaultConfig {
        applicationId = "pe.com.comparadorprecios"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "SCAN_BASE_URL", "\"$scanBaseUrl\"")
        buildConfigField("String", "CLERK_PUBLISHABLE_KEY", "\"$clerkPublishableKey\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

// Room 2.8.4's annotation processor pulls kotlin-metadata-jvm transitively, but the version
// it resolves by default can't read metadata produced by Kotlin 2.4.0 (required by Clerk) —
// confirmed via a real kapt failure: "Provided Metadata instance has version 2.4.0, while
// maximum supported version is 2.3.0". kotlin-metadata-jvm 2.4.10 (released alongside Kotlin
// 2.4.10) does support it, so force it on kapt's classpath specifically.
configurations.matching { it.name.contains("kapt", ignoreCase = true) }.configureEach {
    resolutionStrategy.force("org.jetbrains.kotlin:kotlin-metadata-jvm:2.4.10")
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.10.00")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.2")
    implementation("androidx.navigation:navigation-compose:2.7.7")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.browser:browser:1.8.0")

    // CameraX — captura puntual (no streaming a IA).
    implementation("androidx.camera:camera-core:1.3.4")
    implementation("androidx.camera:camera-camera2:1.3.4")
    implementation("androidx.camera:camera-lifecycle:1.3.4")
    implementation("androidx.camera:camera-view:1.3.4")

    // Lector de códigos de barras: corre en el celular (sin internet y sin costo). Modelo incluido en la app.
    implementation("com.google.mlkit:barcode-scanning:17.3.0")

    // Red — Retrofit + OkHttp (timeout 60s: el backend tiene maxDuration = 60).
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-kotlinx-serialization:2.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.squareup.okhttp3:logging-interceptor:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Historial local — Room (solo dispositivo, sin nube).
    implementation("androidx.room:room-runtime:2.8.4")
    implementation("androidx.room:room-ktx:2.8.4")
    kapt("androidx.room:room-compiler:2.8.4")

    // Notificaciones push (FCM). Sin google-services.json la librería queda inerte (ver PushRegistrar.isAvailable).
    implementation("com.google.firebase:firebase-messaging:24.1.0")

    // Mapa con ruta a la tienda — OpenStreetMap, sin API key ni facturación.
    implementation("org.osmdroid:osmdroid-android:6.1.20")

    // Persistencia local — bandera de onboarding.
    implementation("androidx.datastore:datastore-preferences:1.2.1")

    // Auth — Clerk (registro/login + verificación de sesión con el backend).
    implementation("com.clerk:clerk-android-api:1.1.5")
    implementation("com.clerk:clerk-android-ui:1.1.5")

    // Permisos: se usa Activity Result API (activity-compose), sin Accompanist.

    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    testImplementation("androidx.arch.core:core-testing:2.2.0")
    testImplementation("org.mockito:mockito-core:5.11.0")
    testImplementation("org.mockito.kotlin:mockito-kotlin:5.3.1")
    testImplementation("androidx.room:room-testing:2.8.4")
    testImplementation("androidx.test:core:1.5.0")
    testImplementation("org.robolectric:robolectric:4.13")
}

if (hasGoogleServices) {
    apply(plugin = "com.google.gms.google-services")
}
