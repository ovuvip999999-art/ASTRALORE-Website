pluginManagement {
    repositories {
        google()
        // Google-hosted Maven Central mirror reduces rate-limit failures on fresh CI runners.
        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // Prefer the Google-hosted mirror before Maven Central to avoid HTTP 429 bursts.
        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
        mavenCentral()
        // Sherpa-ONNX publishes its Android AAR through JitPack.
        maven { url = uri("https://jitpack.io") }
    }
}
rootProject.name = "ASTRA"
include(":app", ":battleground")
project(":battleground").projectDir = file("../battleground")
