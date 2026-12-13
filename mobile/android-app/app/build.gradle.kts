plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.rawshuffle.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.rawshuffle.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 20
        versionName = "1.3.12"
    }

    signingConfigs {
        create("release") {
            val ksPath = System.getenv("RAWSHUFFLE_KEYSTORE_PATH") ?: "../release.keystore"
            val ksFile = file(ksPath)
            if (ksFile.exists()) {
                storeFile = ksFile
                storePassword = System.getenv("RAWSHUFFLE_KEYSTORE_PASSWORD") ?: "rawshuffle123"
                keyAlias = System.getenv("RAWSHUFFLE_KEY_ALIAS") ?: "rawshuffle"
                keyPassword = System.getenv("RAWSHUFFLE_KEY_PASSWORD") ?: "rawshuffle123"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val ksPath = System.getenv("RAWSHUFFLE_KEYSTORE_PATH") ?: "../release.keystore"
            signingConfig = if (file(ksPath).exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media:media:1.7.0")
}
