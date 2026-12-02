import java.net.URL
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val releaseStoreFile = System.getenv("ASTRA_KEYSTORE_PATH")
val releaseStorePassword = System.getenv("ASTRA_KEYSTORE_PASSWORD")
val releaseKeyAlias = System.getenv("ASTRA_KEY_ALIAS")
val releaseKeyPassword = System.getenv("ASTRA_KEY_PASSWORD")
val hasReleaseSigning = listOf(
    releaseStoreFile,
    releaseStorePassword,
    releaseKeyAlias,
    releaseKeyPassword
).all { !it.isNullOrBlank() }

android {
    namespace = "com.astralore.astra"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.astralore.astra"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    if (hasReleaseSigning) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseStoreFile!!)
                storePassword = releaseStorePassword!!
                keyAlias = releaseKeyAlias!!
                keyPassword = releaseKeyPassword!!
            }
        }
    }

    buildTypes {
        getByName("release") {
            // Obfuscates/minifies the native Android wrapper. This is not a substitute
            // for keeping credentials and private data on the server.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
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

    // This app uses Android WebView and contains no ABI-specific native code.
    // The resulting APK is architecture-independent and works across supported Android ABIs.
}

val sherpaAar = layout.buildDirectory.file("deps/sherpa-onnx-2.0.3.aar")
val downloadSherpaOnnxAar by tasks.registering {
    outputs.file(sherpaAar)
    doLast {
        val target = sherpaAar.get().asFile
        if (!target.exists() || target.length() == 0L) {
            target.parentFile.mkdirs()
            val temp = file("$target.part")
            val url = URL("https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-2.0.3.aar")
            url.openConnection().apply {
                connectTimeout = 20000
                readTimeout = 120000
            }.getInputStream().use { input ->
                temp.outputStream().use { output -> input.copyTo(output) }
            }
            val digest = MessageDigest.getInstance("SHA-256")
                .digest(temp.readBytes()).joinToString("") { "%02x".format(it) }
            check(digest == "4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50") {
                "Sherpa-ONNX AAR checksum verification failed"
            }
            check(temp.renameTo(target)) { "Could not install Sherpa-ONNX AAR" }
        }
    }
}

tasks.named("preBuild").configure {
    dependsOn(downloadSherpaOnnxAar)
}

dependencies {
    // Official upstream Sherpa-ONNX Android AAR, SHA-256 verified before compilation.
    implementation(files(sherpaAar))
}
