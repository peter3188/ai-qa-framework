import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { defineQaConfig, type ImpactReport, type ModuleGraph } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dashboardCollect } from '../src/commands/dashboard.ts'
import { gate } from '../src/commands/gate.ts'
import { declaredSteps, readModuleGraphs, type RunOptions } from '../src/commands/run.ts'
import { trace } from '../src/commands/trace.ts'
import { globFiles, loadDeclaredReports, repoRelative } from '../src/reports.ts'

// Real report shapes (packages/runner/test/fixtures/xml), installed into two declared projects.
const RUNNER_DIR = dirname(dirname(createRequire(import.meta.url).resolve('@aqf/runner')))
const FIXTURES = join(RUNNER_DIR, 'test/fixtures/xml')

const PROJECTS = [
  {
    dir: 'apps/android',
    platform: 'android',
    commands: { unit: './gradlew test {tests}', mutation: './gradlew pitest' },
    tests: ['app/src/test/**/*.kt'],
    reports: {
      unit: [{ format: 'junit', path: 'app/build/test-results/**/*.xml', tool: 'gradle' }],
      e2e: [{ format: 'junit', path: 'build/maestro.xml', tool: 'maestro' }],
      coverage: [
        { format: 'jacoco', path: 'app/build/jacoco.xml', sourceRoot: 'app/src/main/java' },
      ],
      mutation: [
        { format: 'pit', path: 'app/build/pit/mutations.xml', sourceRoot: 'app/src/main/java' },
      ],
    },
  },
  {
    dir: 'apps/unity',
    platform: 'unity',
    commands: { unit: 'unity test' },
    reports: {
      unit: [{ format: 'nunit', path: 'results/*.xml' }],
      coverage: [{ format: 'lcov', path: 'coverage/lcov.info', stripPrefix: '/github/workspace/' }],
    },
  },
  {
    dir: 'apps/ios',
    platform: 'ios',
    reports: { unit: [{ format: 'junit', path: 'build/junit.xml' }] },
  },
]

let cwd: string
const put = async (path: string, content: string) => {
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await writeFile(join(cwd, path), content)
}
const copy = async (fixture: string, path: string) => {
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await copyFile(join(FIXTURES, fixture), join(cwd, path))
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-projects-'))
  await put('qa.config.mjs', `export default ${JSON.stringify({ projects: PROJECTS })}\n`)
  await copy(
    'gradle-junit.xml',
    'apps/android/app/build/test-results/testDebugUnitTest/TEST-CartTest.xml',
  )
  await copy('maestro-junit.xml', 'apps/android/build/maestro.xml')
  await copy('jacoco.xml', 'apps/android/app/build/jacoco.xml')
  await copy('pit-mutations.xml', 'apps/android/app/build/pit/mutations.xml')
  await copy('unity-nunit.xml', 'apps/unity/results/editmode.xml')
  await put(
    'apps/unity/coverage/lcov.info',
    'SF:/github/workspace/apps/unity/Assets/Scripts/Inventory.cs\nDA:3,1\nDA:4,0\nend_of_record\n',
  )
  await put('package.json', JSON.stringify({ workspaces: ['apps/*'] }))
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const config = () => defineQaConfig({ projects: PROJECTS as never })

describe('globFiles', () => {
  it('walks only the static prefix and returns sorted relative paths', async () => {
    await put('apps/android/app/build/test-results/b/TEST-B.xml', '<testsuite/>')
    expect(await globFiles(join(cwd, 'apps/android'), 'app/build/test-results/**/*.xml')).toEqual([
      'app/build/test-results/b/TEST-B.xml',
      'app/build/test-results/testDebugUnitTest/TEST-CartTest.xml',
    ])
  })

  it('handles exact paths and missing folders', async () => {
    expect(await globFiles(join(cwd, 'apps/android'), 'build/maestro.xml')).toEqual([
      'build/maestro.xml',
    ])
    expect(await globFiles(join(cwd, 'apps/android'), 'build/nope.xml')).toEqual([])
    expect(await globFiles(join(cwd, 'apps/missing'), 'out/**/*.xml')).toEqual([])
  })
})

describe('repoRelative (test file paths of declared reports)', () => {
  it('reads relative paths from the project folder', () => {
    expect(repoRelative('.maestro/cart.yaml', 'apps/android', '/repo')).toBe(
      'apps/android/.maestro/cart.yaml',
    )
    expect(repoRelative('./.maestro/cart.yaml', 'apps/android', '/repo')).toBe(
      'apps/android/.maestro/cart.yaml',
    )
    expect(repoRelative('apps/android/x.kt', 'apps/android', '/repo')).toBe('apps/android/x.kt')
    expect(repoRelative('apps/android', 'apps/android', '/repo')).toBe('apps/android')
  })

  it('cuts absolute paths at the checkout or at the project folder', () => {
    expect(repoRelative('/repo/apps/android/.maestro/a.yaml', 'apps/android', '/repo')).toBe(
      'apps/android/.maestro/a.yaml',
    )
    expect(
      repoRelative('/home/runner/work/x/x/apps/android/.maestro/a.yaml', 'apps/android', '/repo'),
    ).toBe('apps/android/.maestro/a.yaml')
    expect(repoRelative('C:\\ci\\apps\\android\\T.cs', 'apps/android', '/repo')).toBe(
      'apps/android/T.cs',
    )
    expect(repoRelative('/elsewhere/T.kt', 'apps/android', '/repo')).toBe('apps/android')
  })

  it('applies to loaded reports, so trace.testFiles (apps/**) matches Maestro flows', async () => {
    await put(
      'apps/android/build/maestro.xml',
      '<testsuites><testsuite name="s"><testcase name="[REQ-001:AC1] x" file=".maestro/a.yaml"/></testsuite></testsuites>',
    )
    const reports = await loadDeclaredReports(cwd, config().projects)
    expect(reports.e2e[0]?.results.tests[0]?.filePath).toBe('apps/android/.maestro/a.yaml')
  })
})

describe('loadDeclaredReports', () => {
  it('reads StrykerJS JSON of a declared project relative to its folder', async () => {
    const stryker = {
      schemaVersion: '2',
      thresholds: { high: 80, low: 60 },
      files: {
        'src/quantity.ts': {
          language: 'typescript',
          source: '',
          mutants: [
            {
              id: '1',
              mutatorName: 'EqualityOperator',
              replacement: 'value <= MIN_QUANTITY',
              location: { start: { line: 4, column: 1 }, end: { line: 4, column: 9 } },
              status: 'Killed',
            },
            {
              id: '2',
              mutatorName: 'StringLiteral',
              location: { start: { line: 9, column: 1 }, end: { line: 9, column: 9 } },
              status: 'Survived',
            },
          ],
        },
      },
    }
    await put('apps/rn/reports/mutation/mutation.json', JSON.stringify(stryker))
    const reports = await loadDeclaredReports(
      cwd,
      defineQaConfig({
        projects: [
          {
            dir: 'apps/rn',
            platform: 'react-native',
            reports: { mutation: [{ format: 'stryker', path: 'reports/mutation/mutation.json' }] },
          },
        ],
      }).projects,
    )
    expect(reports.mutation).toHaveLength(1)
    expect(reports.mutation[0]?.tool).toBe('stryker')
    expect(reports.mutation[0]?.files.map((f) => [f.path, f.mutants.map((m) => m.status)])).toEqual([
      ['apps/rn/src/quantity.ts', ['Killed', 'Survived']],
    ])
  })

  it('labels tests <platform>/<tool>, rebases coverage and reads mutation results', async () => {
    const reports = await loadDeclaredReports(cwd, config().projects)

    expect(reports.unit.map((r) => [r.results.tool.name, r.results.tests.length])).toEqual([
      ['android/gradle', 4],
      ['unity/nunit', 4],
    ])
    expect(reports.e2e.map((r) => r.results.tool.name)).toEqual(['android/maestro'])
    expect(reports.unit[0]?.results.tests[0]?.filePath).toBe('apps/android')
    expect(reports.lcov).toEqual([
      {
        text: expect.stringContaining('SF:apps/android/app/src/main/java/com/example/cart/Cart.kt'),
        workspaceDir: '',
      },
      {
        text: 'SF:apps/unity/Assets/Scripts/Inventory.cs\nDA:3,1\nDA:4,0\nend_of_record\n',
        workspaceDir: '',
      },
    ])
    expect(reports.coverageDirs).toEqual(['apps/android', 'apps/unity'])
    expect(reports.mutation[0]?.files[0]?.path).toBe(
      'apps/android/app/src/main/java/com/example/cart/Cart.kt',
    )
    expect(reports.notes).toEqual(['apps/ios: 리포트 없음 (build/junit.xml)'])
  })

  it('keeps relative lcov paths relative to the source root and notes unreadable reports', async () => {
    await put('apps/ios/build/junit.xml', '<not-junit/>')
    const reports = await loadDeclaredReports(cwd, [
      ...config().projects.filter((p) => p.dir === 'apps/ios'),
      defineQaConfig({
        projects: [
          {
            dir: 'apps/web2',
            platform: 'web',
            reports: { coverage: [{ format: 'lcov', path: 'lcov.info', sourceRoot: 'src' }] },
          },
        ],
      }).projects[0]!,
    ])
    expect(reports.notes).toEqual([
      'apps/ios/build/junit.xml: 읽지 못함 (not a JUnit XML report (no <testsuites> or <testsuite>))',
      'apps/web2: 리포트 없음 (lcov.info)',
    ])
    await put('apps/web2/lcov.info', 'SF:a.ts\nDA:1,1\nend_of_record\n')
    const web = await loadDeclaredReports(
      cwd,
      defineQaConfig({
        projects: [
          {
            dir: 'apps/web2',
            platform: 'web',
            reports: { coverage: [{ format: 'lcov', path: 'lcov.info', sourceRoot: 'src' }] },
          },
        ],
      }).projects,
    )
    expect(web.lcov).toEqual([
      { text: 'SF:a.ts\nDA:1,1\nend_of_record\n', workspaceDir: 'apps/web2/src' },
    ])
  })
})

describe('qa gate with declared projects', () => {
  const CART = 'apps/android/app/src/main/java/com/example/cart/Cart.kt'
  const diff = [
    `diff --git a/${CART} b/${CART}`,
    `--- a/${CART}`,
    `+++ b/${CART}`,
    '@@ -9,0 +10,1 @@',
    '+if (q < 1) return false',
    '@@ -11,0 +12,1 @@',
    '+if (q > 99) return false',
    '@@ -13,0 +14,1 @@',
    '+return true',
    'diff --git a/apps/android/app/src/test/kotlin/CartTest.kt b/apps/android/app/src/test/kotlin/CartTest.kt',
    '--- a/apps/android/app/src/test/kotlin/CartTest.kt',
    '+++ b/apps/android/app/src/test/kotlin/CartTest.kt',
    '@@ -0,0 +1,1 @@',
    '+class CartTest',
  ].join('\n')

  it('judges Android and Unity results with the same rules as the web', async () => {
    const result = await gate({
      cwd,
      vitest: [],
      playwright: [],
      lcov: [],
      head: 'HEAD',
      base: 'abc',
      out: 'reports/gate',
      jobs: JSON.stringify({ static: 'success', unit: 'success' }),
      git: { changedFiles: async () => [], unifiedDiff: async () => diff },
      now: new Date('2026-12-13T00:00:00.000Z'),
    })
    const report = JSON.parse(await readFile(join(cwd, 'reports/gate/gate.json'), 'utf8'))
    const rule = (id: string) => report.rules.find((r: { id: string }) => r.id === id)

    // Gradle: 1 failure, Maestro: 1 failure, Unity: 1 failure.
    expect(rule('G2')).toMatchObject({ status: 'failed', summary: '실패 3건 / 10건' })
    // Cart.kt lines 10, 12 covered and 14 not (JaCoCo); the Kotlin test file is not source.
    expect(rule('G5')).toMatchObject({ status: 'failed', summary: '66.7% (2/3줄)' })
    // PIT: line 12 killed, line 14 survived.
    expect(rule('G7')).toMatchObject({ status: 'failed' })
    expect(rule('G9')).toMatchObject({ summary: '재시도 후 통과 1건' })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('> apps/ios: 리포트 없음 (build/junit.xml)')
  })
})

describe('qa trace with declared projects', () => {
  it('shows which platform covers each acceptance criterion', async () => {
    await put('apps/android/app/src/main/java/com/example/cart/Cart.kt', 'class Cart\n')
    await put(
      'requirements/REQ-001.md',
      '---\nid: REQ-001\ntitle: Quantity\npriority: high\ncomponents:\n  - apps/android/app/src/main/java/com/example/cart/Cart.kt\n---\n\n## 수용 기준\n\n- AC1: accepts 1 to 99\n- AC4: rejects decimals\n- AC5: clears errors\n',
    )
    const result = await trace({
      cwd,
      dir: 'requirements',
      vitest: [],
      playwright: [],
      out: 'reports/trace',
      strict: false,
    })
    const md = await readFile(join(cwd, 'reports/trace/trace.md'), 'utf8')
    expect(md).toContain('android/gradle: [REQ-001:AC1] accepts 1 to 99()')
    expect(md).toContain('unity/nunit: Inventory.InventoryTests.AcceptsOneToNinetyNine')
    expect(md).toContain('unity/nunit: Inventory.InventoryTests.REQ_001_AC4_RejectsDecimals')
    expect(md).toContain('android/maestro: cart quantity [REQ-001:AC5]')
    expect(result.exitCode).toBe(0)
  })
})

describe('qa dashboard collect with declared projects', () => {
  it('counts declared tests and mutants in the snapshot', async () => {
    await dashboardCollect({
      cwd,
      vitest: [],
      playwright: [],
      mutation: [],
      out: 'reports/dashboard',
      run: {
        id: '1-1',
        sha: 'abcdef1',
        ref: 'main',
        event: 'push',
        createdAt: '2026-12-13T00:00:00.000Z',
      },
    })
    const snapshot = JSON.parse(
      await readFile(join(cwd, 'reports/dashboard/snapshot.json'), 'utf8'),
    )
    expect(snapshot.metrics).toMatchObject({ tests: 10, failedTests: 3 })
    expect(snapshot.mutation.map((m: { path: string }) => m.path)).toContain(
      'apps/android/app/src/main/java/com/example/cart/Cart.kt',
    )
  })
})

describe('declaredSteps (qa run)', () => {
  const projects = () => config().projects
  const report = (changed: string[], fullRun: string[] = []) =>
    ({
      changedFiles: changed.map((path) => ({ path, status: 'modified' })),
      fullRunReasons: fullRun,
    }) as unknown as ImpactReport

  it('runs every declared command in shadow mode, without the {tests} placeholder', () => {
    expect(declaredSteps(projects(), report([]), { kind: 'unit', mode: 'shadow' })).toEqual([
      {
        command: 'sh',
        args: ['-c', './gradlew test'],
        cwd: 'apps/android',
        label: 'unit: apps/android (android)',
      },
      {
        command: 'sh',
        args: ['-c', 'unity test'],
        cwd: 'apps/unity',
        label: 'unit: apps/unity (unity)',
      },
    ])
  })

  it('runs only changed projects in enforce mode, unless a full run is required', () => {
    const changed = report(['apps/unity/Assets/Scripts/Inventory.cs', 'docs/a.md'])
    expect(
      declaredSteps(projects(), changed, { kind: 'unit', mode: 'enforce' }).map((s) => s.cwd),
    ).toEqual(['apps/unity'])
    const renamed = {
      ...report([]),
      changedFiles: [{ path: 'x.kt', status: 'renamed', oldPath: 'apps/android/x.kt' }],
    } as unknown as ImpactReport
    expect(
      declaredSteps(projects(), renamed, { kind: 'unit', mode: 'enforce' }).map((s) => s.cwd),
    ).toEqual(['apps/android'])
    expect(
      declaredSteps(projects(), report([], ['package.json']), { kind: 'unit', mode: 'enforce' }),
    ).toHaveLength(2)
    expect(
      declaredSteps(projects(), report(['apps/androidx/a.kt']), { kind: 'unit', mode: 'enforce' }),
    ).toEqual([])
  })

  it('mutates all projects with scope all, changed ones otherwise, and skips projects without the command', () => {
    expect(
      declaredSteps(projects(), report([]), { kind: 'mutation', mode: 'shadow', scope: 'all' }).map(
        (s) => s.cwd,
      ),
    ).toEqual(['apps/android'])
    expect(
      declaredSteps(projects(), report([]), { kind: 'mutation', mode: 'shadow', scope: 'changed' }),
    ).toEqual([])
    expect(declaredSteps(projects(), report([]), { kind: 'e2e', mode: 'shadow' })).toEqual([])
  })
})

describe('declaredSteps with modules (Gradle module graph)', () => {
  const android = defineQaConfig({
    projects: [
      {
        dir: 'apps/android',
        platform: 'android',
        commands: {
          unit: './gradlew {modules} {tests}',
          e2e: 'maestro test .maestro/',
          mutation: './gradlew {modules}',
        },
        tests: ['*/src/test/**'],
        modules: {
          graph: 'gradle',
          tasks: {
            ':core': { unit: ':core:test :core:jacocoTestReport', mutation: ':core:pitest' },
            ':lib': { unit: ':lib:test' },
          },
          triggers: { e2e: [':app'] },
        },
      },
    ],
  }).projects
  // :app → :core, :lib stands alone
  const graph: ModuleGraph = {
    modules: [
      { path: ':app', dir: 'app', dependsOn: [':core'] },
      { path: ':core', dir: 'core', dependsOn: [] },
      { path: ':lib', dir: 'lib', dependsOn: [] },
    ],
    buildFiles: ['**/build.gradle.kts'],
  }
  const graphs = new Map<string, ModuleGraph | Error>([['apps/android', graph]])
  const ignore = defineQaConfig().impact.ignore
  const report = (changed: string[], fullRun: string[] = []) =>
    ({
      changedFiles: changed.map((path) => ({ path, status: 'modified' })),
      fullRunReasons: fullRun,
    }) as unknown as ImpactReport
  const plan = (
    kind: 'unit' | 'e2e' | 'mutation',
    changed: string[],
    extra: Partial<Pick<RunOptions, 'mode'>> = {},
  ) =>
    declaredSteps(
      android,
      report(changed),
      { kind, mode: 'enforce', scope: 'changed', ...extra },
      {
        graphs,
        ignore,
      },
    ).map((s) => `${s.args[1]} | ${s.label}`)

  it('runs the tasks of the changed module and of modules that depend on it', () => {
    expect(plan('unit', ['apps/android/core/src/main/kotlin/A.kt'])).toEqual([
      './gradlew :core:test :core:jacocoTestReport | unit: apps/android (android) [:app :core]',
    ])
    expect(plan('mutation', ['apps/android/core/src/main/kotlin/A.kt'])).toEqual([
      './gradlew :core:pitest | mutation: apps/android (android) [:app :core]',
    ])
    // :app has no unit tasks; the E2E trigger fires.
    expect(plan('e2e', ['apps/android/core/src/main/kotlin/A.kt'])).toEqual([
      'maestro test .maestro/ | e2e: apps/android (android) [:app :core]',
    ])
  })

  it('skips a step when no affected module has a task or trigger for it', () => {
    expect(plan('unit', ['apps/android/app/src/main/kotlin/Main.kt'])).toEqual([])
    expect(plan('e2e', ['apps/android/lib/src/main/kotlin/L.kt'])).toEqual([])
    // A test-only change stays in its module: no E2E for :app.
    expect(plan('e2e', ['apps/android/core/src/test/kotlin/ATest.kt'])).toEqual([])
    expect(plan('unit', ['apps/android/core/src/test/kotlin/ATest.kt'])).toEqual([
      './gradlew :core:test :core:jacocoTestReport | unit: apps/android (android) [:core]',
    ])
  })

  it('runs every module for build configuration, a full run, shadow mode or an unreadable graph', () => {
    const all =
      './gradlew :core:test :core:jacocoTestReport :lib:test | unit: apps/android (android) [all modules]'
    expect(plan('unit', ['apps/android/core/build.gradle.kts'])).toEqual([all])
    expect(plan('unit', ['apps/android/.maestro/flow.yaml'])).toEqual([all])
    expect(plan('unit', [], { mode: 'shadow' })).toEqual([all])
    expect(
      declaredSteps(
        android,
        report([], ['package.json']),
        { kind: 'unit', mode: 'enforce' },
        {
          graphs,
        },
      ).map((s) => s.args[1]),
    ).toEqual(['./gradlew :core:test :core:jacocoTestReport :lib:test'])
    const broken = new Map([['apps/android', new Error('custom projectDir')]])
    expect(
      declaredSteps(
        android,
        report(['apps/android/lib/src/main/kotlin/L.kt']),
        { kind: 'e2e', mode: 'enforce' },
        { graphs: broken },
      ).map((s) => s.label),
    ).toEqual(['e2e: apps/android (android) [all modules]'])
  })

  it('ignores documentation changes (impact.ignore)', () => {
    expect(plan('unit', ['apps/android/README.md'])).toEqual([])
    expect(
      plan('e2e', ['apps/android/README.md', 'apps/android/app/src/main/kotlin/M.kt']),
    ).toEqual(['maestro test .maestro/ | e2e: apps/android (android) [:app]'])
  })
})

describe('readModuleGraphs', () => {
  it('reads the Gradle graph of projects with modules and keeps read errors as values', async () => {
    await put('apps/android/settings.gradle.kts', 'include(":core", ":app")\n')
    await put(
      'apps/android/app/build.gradle.kts',
      'dependencies { implementation(project(":core")) }\n',
    )
    await put('apps/broken/settings.gradle.kts', 'include(*names)\n')
    const projects = defineQaConfig({
      projects: [
        { dir: 'apps/android', platform: 'android', modules: { graph: 'gradle' } },
        { dir: 'apps/broken', platform: 'android', modules: { graph: 'gradle' } },
        { dir: 'apps/unity', platform: 'unity' },
      ],
    }).projects
    const graphs = await readModuleGraphs(cwd, projects)

    expect([...graphs.keys()]).toEqual(['apps/android', 'apps/broken'])
    expect((graphs.get('apps/android') as ModuleGraph).modules).toEqual([
      { path: ':app', dir: 'app', dependsOn: [':core'] },
      { path: ':core', dir: 'core', dependsOn: [] },
    ])
    expect(graphs.get('apps/broken')).toBeInstanceOf(Error)
  })

  it('reads the SwiftPM target graph with the swiftpm reader', async () => {
    await put(
      'apps/ios/Package.swift',
      'let package = Package(name: "P", targets: [\n  .target(name: "Core"),\n  .testTarget(name: "CoreTests", dependencies: ["Core"]),\n])\n',
    )
    const projects = defineQaConfig({
      projects: [{ dir: 'apps/ios', platform: 'ios', modules: { graph: 'swiftpm' } }],
    }).projects
    const graphs = await readModuleGraphs(cwd, projects)
    expect((graphs.get('apps/ios') as ModuleGraph).modules).toEqual([
      { path: 'Core', dir: 'Sources/Core', dependsOn: [] },
      { path: 'CoreTests', dir: 'Tests/CoreTests', dependsOn: ['Core'] },
    ])
  })
})
