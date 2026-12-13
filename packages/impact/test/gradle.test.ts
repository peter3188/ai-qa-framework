import { matchesGlob } from 'node:path'
import type { ModuleGraph } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  parseGradleDependencies,
  parseGradleSettings,
  readGradleModuleGraph,
  selectModules,
  stripComments,
} from '../src/index.ts'

describe('stripComments', () => {
  it('removes line and block comments but keeps // inside strings', () => {
    const source = 'a // x\nb /* y\nz */ c\nurl("https://repo.example.com//m2") // tail'
    expect(stripComments(source)).toBe('a \nb   c\nurl("https://repo.example.com//m2") \n')
  })

  it('keeps escaped quotes inside strings', () => {
    expect(stripComments('"a\\"//b" // c')).toBe('"a\\"//b" \n')
  })
})

describe('parseGradleSettings', () => {
  it('reads Kotlin DSL include(...) calls, also across lines', () => {
    const settings = `
      rootProject.name = "sample"
      include(":core", ":app")
      include(
        ":feature:login",
      )
    `
    expect(parseGradleSettings(settings)).toEqual({
      modules: [':app', ':core', ':feature', ':feature:login'],
      includedBuilds: [],
    })
  })

  it('reads Groovy include lists and names without a leading colon', () => {
    expect(parseGradleSettings("include ':core', 'app'\ninclude 'lib'\n").modules).toEqual([
      ':app',
      ':core',
      ':lib',
    ])
  })

  it('ignores commented-out modules and collects included builds', () => {
    const settings = `
      pluginManagement { includeBuild("build-logic") }
      // include(":old")
      /* include(":older") */
      include(":core")
    `
    expect(parseGradleSettings(settings)).toEqual({
      modules: [':core'],
      includedBuilds: ['build-logic'],
    })
  })

  it('refuses what it cannot read for certain', () => {
    expect(() => parseGradleSettings('include(*modules.toTypedArray())')).toThrow(
      'non-literal arguments',
    )
    expect(() =>
      parseGradleSettings('include(":core")\nproject(":core").projectDir = file("lib/core")'),
    ).toThrow('custom projectDir')
  })
})

describe('parseGradleDependencies', () => {
  const known = [':app', ':core', ':feature-login']

  it('reads project(":x") in Kotlin and Groovy forms and type-safe accessors', () => {
    const script = `
      dependencies {
        implementation(project(":core"))
        api project(':feature-login')
        testImplementation(project(path = ":core"))
        implementation(projects.featureLogin)
      }
    `
    expect(parseGradleDependencies(script, known)).toEqual([':core', ':feature-login'])
  })

  it('has no dependencies without project references', () => {
    expect(parseGradleDependencies('plugins { kotlin("jvm") }', known)).toEqual([])
  })

  it('refuses unknown or computed references', () => {
    expect(() => parseGradleDependencies('implementation(project(":nope"))', known)).toThrow(
      'unknown project :nope',
    )
    expect(() => parseGradleDependencies('implementation(project(name))', known)).toThrow(
      'not a literal path',
    )
    expect(() => parseGradleDependencies('implementation(projects.nope)', known)).toThrow(
      'unknown project accessor projects.nope',
    )
  })
})

describe('readGradleModuleGraph', () => {
  const reader = (files: Record<string, string>) => async (path: string) => {
    const text = files[path]
    if (text === undefined) throw Object.assign(new Error(`ENOENT ${path}`), { code: 'ENOENT' })
    return text
  }

  it('builds modules with folders and dependencies', async () => {
    const graph = await readGradleModuleGraph(
      '/p',
      reader({
        'settings.gradle.kts': 'include(":core", ":app", ":feature:login")',
        'app/build.gradle.kts': 'dependencies { implementation(project(":core")) }',
        'feature/login/build.gradle': "dependencies { implementation project(':core') }",
      }),
    )
    expect(graph.modules).toEqual([
      { path: ':app', dir: 'app', dependsOn: [':core'] },
      { path: ':core', dir: 'core', dependsOn: [] },
      { path: ':feature', dir: 'feature', dependsOn: [] },
      { path: ':feature:login', dir: 'feature/login', dependsOn: [':core'] },
    ])
    expect(graph.buildFiles).toContain('gradle/**')
  })

  it('adds included builds to the build configuration', async () => {
    const graph = await readGradleModuleGraph(
      '/p',
      reader({ 'settings.gradle': 'includeBuild("./build-logic/")\ninclude ":core"' }),
    )
    expect(graph.buildFiles).toContain('build-logic/**')
  })

  it('throws without a settings file and passes other read errors on', async () => {
    await expect(readGradleModuleGraph('/p', reader({}))).rejects.toThrow('no settings.gradle')
    const denied = async () => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    }
    await expect(readGradleModuleGraph('/p', denied)).rejects.toThrow('EACCES')
  })
})

describe('selectModules', () => {
  // :app → :core ← :feature:login ; :tool stands alone
  const graph: ModuleGraph = {
    modules: [
      { path: ':app', dir: 'app', dependsOn: [':core', ':feature:login'] },
      { path: ':core', dir: 'core', dependsOn: [] },
      { path: ':feature', dir: 'feature', dependsOn: [] },
      { path: ':feature:login', dir: 'feature/login', dependsOn: [':core'] },
      { path: ':tool', dir: 'tool', dependsOn: [] },
    ],
    buildFiles: ['settings.gradle.kts', '**/build.gradle.kts', 'gradle/**', '**/*.versions.toml'],
  }
  const tests = ['*/src/test/**', 'feature/*/src/test/**']
  const select = (...changes: { path: string; oldPath?: string }[]) =>
    selectModules(graph, changes, tests, matchesGlob)

  it('selects a changed module and everything that depends on it, transitively', () => {
    expect(select({ path: 'core/src/main/kotlin/A.kt' })).toEqual({
      all: false,
      modules: [':app', ':core', ':feature:login'],
    })
    expect(select({ path: 'feature/login/src/main/kotlin/L.kt' })).toEqual({
      all: false,
      modules: [':app', ':feature:login'],
    })
    expect(select({ path: 'tool/src/main/kotlin/T.kt' })).toEqual({
      all: false,
      modules: [':tool'],
    })
  })

  it('assigns a file to the deepest module folder', () => {
    expect(select({ path: 'feature/README.txt' })).toEqual({ all: false, modules: [':feature'] })
  })

  it('selects only the module itself for test-only changes', () => {
    expect(select({ path: 'core/src/test/kotlin/ATest.kt' })).toEqual({
      all: false,
      modules: [':core'],
    })
    expect(
      select({ path: 'core/src/test/kotlin/ATest.kt' }, { path: 'tool/src/main/kotlin/T.kt' }),
    ).toEqual({ all: false, modules: [':core', ':tool'] })
  })

  it('counts both sides of a move', () => {
    expect(select({ path: 'tool/src/main/kotlin/A.kt', oldPath: 'core/src/main/kotlin/A.kt' })).toEqual(
      { all: false, modules: [':app', ':core', ':feature:login', ':tool'] },
    )
  })

  it('selects every module for build configuration or files outside the modules', () => {
    expect(select({ path: 'core/build.gradle.kts' })).toEqual({
      all: true,
      reason: 'core/build.gradle.kts: build configuration',
    })
    expect(select({ path: 'gradle/libs.versions.toml' }).all).toBe(true)
    expect(select({ path: 'settings.gradle.kts' }).all).toBe(true)
    expect(select({ path: '.maestro/flow.yaml' })).toEqual({
      all: true,
      reason: '.maestro/flow.yaml: outside every module',
    })
  })

  it('selects nothing for no changes', () => {
    expect(select()).toEqual({ all: false, modules: [] })
  })
})
