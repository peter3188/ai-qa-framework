// 스터디룸 예약 (가상 서비스, specs/study-room-booking.md). 정적 페이지 3개가 이 파일을 함께 쓴다.
// 데이터는 브라우저 localStorage에만 저장한다. mutants.mjs가 이 파일의 문자열을 바꿔 결함을 심는다.

const KEY = 'study-room'
const LOCK_AFTER = 5
const COUPON = 'FIRST'
const WRONG = '아이디 또는 비밀번호가 올바르지 않습니다.'
const LOCKED = '로그인 시도가 5회 실패해 잠겼습니다.'

function load() {
  try {
    return {
      fails: 0,
      user: null,
      seq: 0,
      reservations: [],
      ...JSON.parse(localStorage.getItem(KEY) ?? '{}'),
    }
  } catch {
    return { fails: 0, user: null, seq: 0, reservations: [] }
  }
}
const save = (s) => localStorage.setItem(KEY, JSON.stringify(s))
const won = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}원`
const $ = (id) => document.getElementById(id)
const isInt = (v) => /^\d+$/.test(v)

export function price({ hours, day, member, coupon }) {
  let total = (day === 'weekend' ? 7000 : 5000) * hours
  if (member === 'student') total = total * 0.7
  if (hours >= 3) total -= 1000
  if (coupon) total -= 2000
  return Math.max(0, Math.round(total))
}

function loginPage() {
  const s = load()
  const lock = () => {
    $('msg').textContent = LOCKED
    $('login-btn').disabled = true
  }
  if (s.fails >= LOCK_AFTER) lock()
  $('login').addEventListener('submit', (e) => {
    e.preventDefault()
    const st = load()
    if (st.fails >= LOCK_AFTER) return lock()
    if ($('id').value === 'tester' && $('pw').value === 'pass1234') {
      save({ ...st, fails: 0, user: 'tester' })
      location.href = 'reserve.html'
      return
    }
    st.fails += 1
    save(st)
    if (st.fails >= LOCK_AFTER) lock()
    else $('msg').textContent = WRONG
  })
}

function requireLogin() {
  if (!load().user) {
    location.replace('index.html')
    return false
  }
  return true
}

function reservePage() {
  if (!requireLogin()) return
  let couponApplied = false
  let submitting = false
  const read = () => ({
    name: $('name').value.trim(),
    people: $('people').value.trim(),
    hours: $('hours').value.trim(),
    day: document.querySelector('input[name=day]:checked').value,
    member: document.querySelector('input[name=member]:checked').value,
  })
  const render = () => {
    const f = read()
    const hours = isInt(f.hours) && +f.hours >= 1 && +f.hours <= 4 ? +f.hours : 0
    $('price').textContent = hours ? won(price({ ...f, hours, coupon: couponApplied })) : '-'
  }
  $('reserve').addEventListener('input', render)
  $('reserve').addEventListener('change', render)
  $('apply').addEventListener('click', () => {
    couponApplied = $('coupon').value.trim().toUpperCase() === COUPON
    $('coupon-msg').textContent = couponApplied
      ? '쿠폰이 적용되었습니다.'
      : '사용할 수 없는 쿠폰입니다.'
    render()
  })
  $('reserve').addEventListener('submit', (e) => {
    e.preventDefault()
    if (submitting) return
    const f = read()
    const errors = []
    if (f.name.length < 2 || f.name.length > 10)
      errors.push('예약자 이름은 2~10자로 입력해 주세요.')
    if (!isInt(f.people) || +f.people < 1 || +f.people > 8)
      errors.push('인원은 1~8명으로 입력해 주세요.')
    if (!isInt(f.hours) || +f.hours < 1 || +f.hours > 4)
      errors.push('이용 시간은 1~4시간으로 입력해 주세요.')
    $('errors').replaceChildren(
      ...errors.map((text) => Object.assign(document.createElement('p'), { textContent: text })),
    )
    if (errors.length) return
    submitting = true
    $('submit').disabled = true
    const s = load()
    s.seq += 1
    const total = price({ ...f, hours: +f.hours, coupon: couponApplied })
    s.reservations.push({ no: `R-${s.seq}`, ...f, total, status: 'confirmed' })
    save(s)
    setTimeout(() => (location.href = 'my.html'), 300)
  })
  render()
}

function myPage() {
  if (!requireLogin()) return
  const render = (s = load()) => {
    const list = $('list')
    list.replaceChildren()
    $('empty').hidden = s.reservations.length > 0
    for (const r of s.reservations) {
      const li = document.createElement('li')
      li.innerHTML = `<h2>예약 ${r.no}</h2><p>상태: ${r.status === 'confirmed' ? '예약 확정' : '취소됨'}</p>
        <dl><dt>결제 금액</dt><dd>${won(r.total)}</dd><dt>인원</dt><dd>${r.people}명</dd><dt>이용 시간</dt><dd>${r.hours}시간</dd></dl>`
      if (r.status === 'confirmed') {
        const button = Object.assign(document.createElement('button'), {
          type: 'button',
          textContent: '예약 취소',
        })
        button.addEventListener('click', () => {
          const st = load()
          const target = st.reservations.find((x) => x.no === r.no)
          target.status = 'cancelled'
          save(st)
          render(st)
        })
        li.append(button)
      }
      list.append(li)
    }
  }
  render()
}

const page = document.body.dataset.page
if (page === 'login') loginPage()
if (page === 'reserve') reservePage()
if (page === 'my') myPage()
