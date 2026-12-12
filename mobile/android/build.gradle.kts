plugins {
    kotlin("jvm") version "2.1.20"
}

group = "ai.blackfrost.omh"
version = "0.1.0"

repositories {
    mavenCentral()
}

dependencies {
    // org.json is an Android platform API: compile against it, but let the
    // Android runtime provide it. This keeps runtimeClasspath free of
    // third-party jars (only kotlin-stdlib), matching the constraint that
    // runtime code uses only java.* / org.json.
    compileOnly("org.json:json:20240303")

    testImplementation(kotlin("test"))
    testImplementation("org.json:json:20240303")
}

kotlin {
    jvmToolchain(17)
}

tasks.withType<Test>().configureEach {
    useJUnitPlatform()
    // Shared parity vectors live at <repo-root>/test-vectors; tests read them
    // via paths relative to this project directory (mobile/android).
    workingDir = projectDir
}