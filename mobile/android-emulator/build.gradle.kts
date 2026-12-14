plugins {
    id("com.android.application") version "8.10.1"
    kotlin("android") version "2.1.20"
}
android {
    namespace = "omhmcp.fixture"
    compileSdk = 35
    defaultConfig {
        applicationId = "omhmcp.fixture"
        minSdk = 28
        targetSdk = 35
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin {
    jvmToolchain(17)
    sourceSets.named("main") { kotlin.srcDir("../android/src/main/kotlin") }
}
dependencies {
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}
