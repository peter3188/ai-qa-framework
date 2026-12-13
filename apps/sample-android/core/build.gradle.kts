// Pure Kotlin/JVM: REQ-001 logic, unit tests (JUnit), coverage (JaCoCo) and mutation testing (PIT).
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    kotlin("jvm")
    jacoco
    id("info.solidsoft.pitest")
}

// Bytecode the Android app can consume; no toolchain download, the running JDK (21) compiles it.
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    testImplementation(platform("org.junit:junit-bom:5.14.4"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    // build/test-results/test/TEST-*.xml → qa.config.ts reports.unit (junit)
    finalizedBy(tasks.jacocoTestReport)
}

tasks.jacocoTestReport {
    dependsOn(tasks.test)
    // build/reports/jacoco/test/jacocoTestReport.xml → qa.config.ts reports.coverage (jacoco)
    reports { xml.required.set(true) }
}

pitest {
    junit5PluginVersion.set("1.2.3")
    targetClasses.set(listOf("dev.aqf.sample.*"))
    outputFormats.set(listOf("XML", "HTML"))
    // build/reports/pitest/mutations.xml → qa.config.ts reports.mutation (pit)
    timestampedReports.set(false)
    // Kotlin's compiler-inserted null checks (Intrinsics.checkNotNullParameter) are not behaviour:
    // removing them gives equivalent mutants that no test can kill.
    avoidCallsTo.set(listOf("kotlin.jvm.internal"))
    threads.set(2)
}
