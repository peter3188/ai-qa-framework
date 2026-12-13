// Minimal Android UI over :core. Plain platform Views (no AndroidX) keep the dependency list short.
// AGP 9 compiles Kotlin itself (built-in Kotlin), so no kotlin-android plugin.
plugins {
    id("com.android.application")
}

android {
    namespace = "dev.aqf.sample.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "dev.aqf.sample.android"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(project(":core"))
}
