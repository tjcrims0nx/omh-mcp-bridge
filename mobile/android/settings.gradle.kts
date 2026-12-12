pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

plugins {
    // Allows Gradle to auto-provision a JDK 17 toolchain if no matching JDK
    // is installed locally (CI provides temurin 17 via setup-java).
    id("org.gradle.toolchains.foojay-resolver-convention") version "0.8.0"
}

rootProject.name = "omhmcp"