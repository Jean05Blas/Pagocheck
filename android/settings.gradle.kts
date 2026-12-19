pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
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

rootProject.name = "YapeAlert"

include(":app")
include(":core:domain")
include(":core:security")
include(":core:database")
include(":core:network")
include(":core:ui")
include(":feature:onboarding")
include(":feature:owner")
include(":feature:worker")
