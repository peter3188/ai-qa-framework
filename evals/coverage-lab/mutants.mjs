// 결함 주입: site/를 복사하고 MUTANTS[id]의 문자열 치환을 적용한다. 치환할 문자열이 정확히 1번
// 나오지 않으면 실패한다(결함이 안 들어간 채 원본을 검사하는 일을 막기 위함). 복사본의 index.html에
// <meta name="aqf-mutant">를 넣어 워크플로가 실제로 결함 사본을 띄웠는지 확인한다.
//
//   node mutants.mjs <id|none> <out-dir>      node mutants.mjs --list
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** expect: 이 결함이 들어가면 'confirmed'가 나와야 하는 REQ:AC (기획서에서 도출, README 표 참고). */
export const MUTANTS = {
  M1: {
    technique: 'boundary-value',
    what: '인원 상한 8 → 9 (9명이 통과)',
    expect: ['REQ-002:AC2'],
    edits: [['+f.people > 8', '+f.people > 9']],
  },
  M2: {
    technique: 'decision-table',
    what: '주말에는 학생 할인이 빠짐',
    expect: ['REQ-003:AC1'],
    edits: [["if (member === 'student')", "if (member === 'student' && day === 'weekday')"]],
  },
  M3: {
    technique: 'boundary-value',
    what: '장시간 할인이 3시간 "이상" → "초과"',
    expect: ['REQ-003:AC2'],
    edits: [['if (hours >= 3)', 'if (hours > 3)']],
  },
  M4: {
    technique: 'decision-table',
    what: '할인 순서가 바뀜(1,000원을 먼저 빼고 학생 할인)',
    expect: ['REQ-003:AC2'],
    edits: [
      [
        "  if (member === 'student') total = total * 0.7\n  if (hours >= 3) total -= 1000",
        "  if (hours >= 3) total -= 1000\n  if (member === 'student') total = total * 0.7",
      ],
    ],
  },
  M5: {
    technique: 'error-guessing',
    what: '예약자 이름 앞뒤 공백을 빼지 않음(공백만 입력해도 통과)',
    expect: ['REQ-002:AC1'],
    edits: [["name: $('name').value.trim(),", "name: $('name').value,"]],
  },
  M6: {
    technique: 'error-guessing',
    what: '중복 제출 방지 없음(빠르게 두 번 누르면 2건)',
    expect: ['REQ-004:AC2'],
    edits: [
      ['    if (submitting) return\n', ''],
      ["    $('submit').disabled = true\n", ''],
    ],
  },
  M7: {
    technique: 'state-transition',
    what: '로그인 잠금이 5회가 아니라 6회째에 걸림',
    expect: ['REQ-001:AC3'],
    edits: [['const LOCK_AFTER = 5', 'const LOCK_AFTER = 6']],
  },
  M8: {
    technique: 'state-transition',
    what: '취소한 예약에도 취소 버튼이 남음',
    expect: ['REQ-004:AC4'],
    edits: [["if (r.status === 'confirmed') {", "if (r.status !== 'none') {"]],
  },
  M9: {
    technique: 'state-transition',
    what: '취소 상태를 저장하지 않음(새로고침하면 다시 예약 확정)',
    expect: ['REQ-004:AC4'],
    edits: [['          save(st)\n          render(st)', '          render(st)']],
  },
  M10: {
    technique: 'error-guessing',
    what: '로그인하지 않아도 예약 화면이 열림',
    expect: ['REQ-001:AC4'],
    edits: [['  if (!load().user) {', '  if (false) {']],
  },
}

function apply(id, out) {
  cpSync(new URL('./site', import.meta.url).pathname, out, { recursive: true })
  if (id === 'none') return
  const mutant = MUTANTS[id]
  if (!mutant) throw new Error(`unknown mutant ${id}`)
  const file = join(out, 'app.js')
  let code = readFileSync(file, 'utf8')
  for (const [from, to] of mutant.edits) {
    const n = code.split(from).length - 1
    if (n !== 1) throw new Error(`${id}: "${from}" found ${n} times (expected 1)`)
    code = code.replace(from, to)
  }
  writeFileSync(file, code)
  const index = join(out, 'index.html')
  writeFileSync(
    index,
    readFileSync(index, 'utf8').replace(
      '<head>',
      `<head>\n    <meta name="aqf-mutant" content="${id}" />`,
    ),
  )
}

const main = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (!main) {
  // imported by score.mjs
} else if (process.argv[2] === '--list') {
  console.log(JSON.stringify(Object.keys(MUTANTS)))
} else if (process.argv[2]) {
  apply(process.argv[2], process.argv[3] ?? '/tmp/coverage-lab-site')
}
