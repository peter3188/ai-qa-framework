// 커버리지 실험 채점: 결함 사본마다 기대한 REQ:AC가 'confirmed'로 잡혔는지, 원본에서 오탐이 없는지 본다.
//   node score.mjs <artifacts-dir> [summary.md]
// <artifacts-dir>/<id>/ 아래에 각 실행의 .qa/explore/<run>/{findings,results}.json 이 있다(id = none | M1 …).
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MUTANTS } from './mutants.mjs'

const [root, summary] = process.argv.slice(2)

function find(dir, name) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return find(path, name)
    return entry === name ? [path] : []
  })
}
const read = (dir, name) => find(dir, name).map((p) => JSON.parse(readFileSync(p, 'utf8')))

function load(id) {
  const dir = join(root, id)
  const findings = read(dir, 'findings.json').flat()
  const tests = read(dir, 'results.json').flatMap((r) => r.results.tests)
  const count = (status) => tests.filter((t) => t.status === status).length
  const refs = (verdict) => [
    ...new Set(findings.filter((f) => f.verdict === verdict).flatMap((f) => f.refs)),
  ]
  return {
    ran: tests.length > 0,
    rows: tests.length,
    passed: count('passed'),
    failed: count('failed'),
    other: tests.length - count('passed') - count('failed'),
    confirmed: refs('confirmed'),
    suspected: refs('suspected'),
    questions: refs('spec-question'),
  }
}

const lines = []
const out = (s = '') => lines.push(s)
let ok = true

const base = load('none')
const baseOk = base.ran && base.confirmed.length === 0 && base.suspected.length === 0
const questionOk = base.questions.includes('REQ-003:AC3')
ok &&= baseOk && questionOk
out('## 블랙박스 커버리지 실험 (evals/coverage-lab)')
out()
out('### 원본 (결함 없음)')
out()
out(
  `- 검사 행 ${base.rows}개: 통과 ${base.passed} · 실패 ${base.failed} · 기타(미검증 등) ${base.other}`,
)
out(
  `- 확정 ${base.confirmed.length} · 의심 ${base.suspected.length} ${baseOk ? '✅ 오탐 없음' : `❌ 오탐 ${[...base.confirmed, ...base.suspected].join(', ')}`}`,
)
out(
  `- 기획 확인 필요: ${base.questions.join(', ') || '없음'} ${questionOk ? '✅ (소문자 쿠폰, 기대대로)' : '❌ REQ-003:AC3 기대'}`,
)
const free = find(join(root, 'none'), 'run.json')
  .map((p) => JSON.parse(readFileSync(p, 'utf8')))
  .filter((r) => r.mode === 'explore')
for (const r of free) {
  out(
    `- 자유 탐색: ${r.usage.steps}단계 · 상태 ${r.coverage.states} · 전이 ${r.coverage.transitions} · 연속 전이 쌍 ${r.coverage.transitionPairs} · 종료 ${r.stopReason} · 확정 ${r.verdicts.confirmed} · 의심 ${r.verdicts.suspected}`,
  )
}
out()
out('### 결함 사본')
out()
out('| 결함 | 기법 | 내용 | 기대 | 확정된 AC | 결과 |')
out('|---|---|---|---|---|---|')
let detected = 0
const ids = Object.keys(MUTANTS).filter((id) => existsSync(join(root, id)))
for (const id of ids) {
  const m = MUTANTS[id]
  const r = load(id)
  const hit = r.ran && m.expect.every((ac) => r.confirmed.includes(ac))
  const extra = r.confirmed.filter((ac) => !m.expect.includes(ac))
  if (hit) detected += 1
  ok &&= hit
  const verdict = !r.ran ? '⚠️ 실행 결과 없음' : hit ? '✅ 검출' : '❌ 놓침'
  out(
    `| ${id} | ${m.technique} | ${m.what} | ${m.expect.join(', ')} | ${r.confirmed.join(', ') || '—'}${extra.length ? ' (추가)' : ''} | ${verdict} |`,
  )
}
out()
out(`**검출 ${detected}/${ids.length}**, 원본 오탐 ${baseOk ? 0 : '있음'}`)
const text = `${lines.join('\n')}\n`
console.log(text)
if (summary) appendFileSync(summary, text)
process.exit(ok ? 0 : 1)
