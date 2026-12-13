// Versions in one place. Upgrades go through Renovate PRs (CLAUDE.md §3).
plugins {
    id("com.android.application") version "9.5.3" apply false
    kotlin("jvm") version "2.4.20" apply false
    id("info.solidsoft.pitest") version "1.19.0" apply false
}
