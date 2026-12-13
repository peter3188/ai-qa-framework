// Android sample app (SUT) for the AI-QA Framework, docs/multiplatform.md §4.
// No Gradle wrapper yet: CI provisions Gradle with gradle/actions/setup-gradle (see README.md).
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "sample-android"

include(":core", ":app")
