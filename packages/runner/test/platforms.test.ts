import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { traceRefsOf } from '@aqf/core'
import {
  coberturaToLcov,
  fromJUnitXml,
  fromNUnitXml,
  fromPitXml,
  jacocoToLcov,
} from '../src/index.ts'

// Reports in the shape each tool writes (docs/multiplatform.md §3): Gradle, Maestro, Unity, PIT,
// JaCoCo and xcresultparser. Expected values are read off the fixture files by hand.
const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures/xml', name), 'utf8')

describe('fromJUnitXml — Gradle (Android unit tests)', () => {
  const run = fromJUnitXml(fixture('gradle-junit.xml'), {
    tool: 'gradle',
    defaultFilePath: 'apps/sample-android/app/src/test',
  })

  it('reads every test case with status, duration and suite', () => {
    expect(run.results.tool.name).toBe('gradle')
    expect(run.results.tests.map((t) => [t.name, t.status, t.duration])).toEqual([
      ['[REQ-001:AC1] accepts 1 to 99()', 'passed', 12],
      ['REQ_001_AC4 rejects decimals()', 'failed', 4],
      ['total()', 'passed', 215],
      ['later()', 'skipped', 0],
    ])
    expect(run.results.tests[0]).toMatchObject({
      suite: ['com.example.cart.CartTest'],
      filePath: 'apps/sample-android/app/src/test',
    })
  })

  it('summarises and marks reruns that passed as flaky', () => {
    expect(run.results.summary).toMatchObject({ tests: 4, passed: 2, failed: 1, skipped: 1 })
    expect(run.results.tests.filter((t) => t.flaky).map((t) => t.name)).toEqual(['total()'])
  })

  it('links both trace id forms to requirements', () => {
    expect(run.results.tests.slice(0, 2).map((t) => traceRefsOf(t))).toEqual([
      [{ id: 'REQ-001', criterion: 'AC1' }],
      [{ id: 'REQ-001', criterion: 'AC4' }],
    ])
  })
})

describe('fromJUnitXml — Maestro (mobile E2E)', () => {
  const run = fromJUnitXml(fixture('maestro-junit.xml'), { tool: 'maestro' })

  it('reads <testsuites>, errors as failures and tags from properties', () => {
    expect(run.results.tests.map((t) => [t.name, t.status, t.duration])).toEqual([
      ['cart quantity [REQ-001:AC5]', 'passed', 12500],
      ['checkout', 'failed', 8500],
    ])
    expect(run.results.tests[0]?.tags).toEqual(['REQ-001:AC5', '@INC-2026-002'])
    expect(traceRefsOf(run.results.tests[0]!)).toEqual([
      { id: 'REQ-001', criterion: 'AC5' },
      { id: 'INC-2026-002' },
    ])
    expect(run.results.tests[0]).not.toHaveProperty('filePath')
  })

  it('also accepts a single <testsuite> root and nested suites', () => {
    const nested = fromJUnitXml(
      '<testsuite name="outer"><testsuite name="inner"><testcase name="a" time="x"/></testsuite></testsuite>',
    )
    expect(nested.results.tests).toEqual([
      expect.objectContaining({
        name: 'a',
        suite: ['outer', 'inner'],
        duration: 0,
        status: 'passed',
      }),
    ])
    expect(nested.results.tool.name).toBe('junit')
  })

  it('treats empty <failure/>, <error/> and <skipped/> elements as results', () => {
    const run = fromJUnitXml(
      '<testsuite><testcase name="f"><failure/></testcase><testcase name="e"><error/></testcase><testcase name="s"><skipped/></testcase><testcase name="r"><flakyError/></testcase></testsuite>',
    )
    expect(run.results.tests.map((t) => [t.name, t.status, t.flaky])).toEqual([
      ['f', 'failed', false],
      ['e', 'failed', false],
      ['s', 'skipped', false],
      ['r', 'passed', true],
    ])
  })

  it('rejects other XML', () => {
    expect(() => fromJUnitXml('<report/>')).toThrow('not a JUnit XML report')
  })
})

describe('fromNUnitXml — Unity Test Framework', () => {
  const run = fromNUnitXml(fixture('unity-nunit.xml'), {
    tool: 'unity',
    defaultFilePath: 'apps/sample-unity/Assets/Tests',
  })

  it('maps NUnit results and uses the full name', () => {
    expect(run.results.tests.map((t) => [t.name, t.status, t.duration])).toEqual([
      ['Inventory.InventoryTests.AcceptsOneToNinetyNine', 'passed', 12],
      ['Inventory.InventoryTests.REQ_001_AC4_RejectsDecimals', 'failed', 4],
      ['Inventory.InventoryTests.Ignored', 'skipped', 0],
      ['Inventory.InventoryTests.Warns', 'passed', 1500],
    ])
    expect(run.results.tests[0]).toMatchObject({
      suite: ['InventoryTests'],
      filePath: 'apps/sample-unity/Assets/Tests',
    })
  })

  it('turns fixture and test categories into trace tags', () => {
    expect(run.results.tests[0]?.tags).toEqual(['REQ-001', 'REQ-001:AC1'])
    expect(traceRefsOf(run.results.tests[0]!)).toEqual([
      { id: 'REQ-001' },
      { id: 'REQ-001', criterion: 'AC1' },
    ])
    expect(traceRefsOf(run.results.tests[1]!)).toContainEqual({ id: 'REQ-001', criterion: 'AC4' })
  })

  it('reports unknown results as other and rejects other XML', () => {
    const odd = fromNUnitXml(
      '<test-run><test-suite type="TestFixture" name="F"><test-case name="x" result="Odd"/></test-suite></test-run>',
    )
    expect(odd.results.tests[0]).toMatchObject({
      name: 'x',
      status: 'other',
      suite: ['F'],
      tags: [],
    })
    expect(odd.results.tests[0]).not.toHaveProperty('filePath')
    expect(() => fromNUnitXml('<testsuites/>')).toThrow('not an NUnit 3 result')
  })
})

describe('fromPitXml — Android mutation testing', () => {
  const run = fromPitXml(fixture('pit-mutations.xml'), {
    sourceRoot: 'apps/sample-android/app/src/main/java/',
  })

  it('groups mutants by repository path and maps PIT statuses', () => {
    expect(run.tool).toBe('pit')
    expect(
      run.files.map((f) => [f.path, f.mutants.map((m) => [m.line, m.status, m.mutator])]),
    ).toEqual([
      [
        'apps/sample-android/app/src/main/java/com/example/cart/Cart.kt',
        [
          [12, 'Killed', 'ConditionalsBoundaryMutator'],
          [14, 'Survived', 'BooleanTrueReturnValsMutator'],
          [20, 'Timeout', 'IncrementsMutator'],
          [1, 'Pending', 'VoidMethodCallMutator'],
        ],
      ],
      [
        'apps/sample-android/app/src/main/java/com/example/cart/util/Price.kt',
        [[3, 'NoCoverage', 'MathMutator']],
      ],
    ])
  })

  it('rejects other XML', () => {
    expect(() => fromPitXml('<report/>', { sourceRoot: 'x' })).toThrow('not a PIT mutations.xml')
  })
})

describe('coverage → lcov', () => {
  it('converts JaCoCo lines (covered = any instruction ran)', () => {
    expect(
      jacocoToLcov(fixture('jacoco.xml'), { sourceRoot: 'apps/sample-android/app/src/main/java' }),
    ).toBe(
      [
        'SF:apps/sample-android/app/src/main/java/com/example/cart/Cart.kt',
        'DA:10,1',
        'DA:12,1',
        'DA:14,0',
        'end_of_record',
        'SF:apps/sample-android/app/src/main/java/com/example/cart/util/Price.kt',
        'DA:3,0',
        'end_of_record',
        '',
      ].join('\n'),
    )
  })

  it('converts Cobertura with the checkout path instead of the runner path, merging classes per file', () => {
    expect(coberturaToLcov(fixture('cobertura.xml'), { sourceRoot: 'apps/sample-ios' })).toBe(
      [
        'SF:apps/sample-ios/Sources/Cart/Cart.swift',
        'DA:5,3',
        'DA:6,2',
        'DA:9,1',
        'DA:20,0',
        'end_of_record',
        '',
      ].join('\n'),
    )
  })

  it('reads JaCoCo groups, returns nothing for empty reports and rejects other XML', () => {
    const grouped =
      '<report><group name="g"><package name="p"><sourcefile name="A.kt"><line nr="1" ci="1"/><line nr="0" ci="1"/></sourcefile></package></group></report>'
    expect(jacocoToLcov(grouped, { sourceRoot: '' })).toBe('SF:p/A.kt\nDA:1,1\nend_of_record\n')
    expect(jacocoToLcov('<report name="empty"/>', { sourceRoot: 'x' })).toBe('')
    expect(() => jacocoToLcov('<coverage/>', { sourceRoot: 'x' })).toThrow(
      'not a JaCoCo XML report',
    )
    expect(() => coberturaToLcov('<report/>', { sourceRoot: 'x' })).toThrow(
      'not a Cobertura XML report',
    )
  })
})
