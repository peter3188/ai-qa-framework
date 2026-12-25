// 블랙박스 커버리지 실험실(evals/coverage-lab) 설정. 정적 서버로 띄운 가상 서비스만 대상으로 한다.
// 데이터는 브라우저 localStorage에만 있고, 검증 행마다 새 브라우저 컨텍스트라 초기화가 필요 없다.
export default {
  blackbox: {
    environments: [
      {
        name: 'local',
        baseUrl: 'http://127.0.0.1:8080/',
        dataPolicy: 'mutable',
        // 기획서 §2의 테스트 계정. 값은 환경변수(coverage-lab.yml이 설정)에서만 읽는다.
        accounts: [{ role: 'member', user: 'LAB_USER', password: 'LAB_PASSWORD' }],
        // 자유 탐색·재실행 전에 로그인한다(docs/blackbox-qa.md §3.2). 설계 모드 행은 자기 setup을 쓴다.
        login: {
          account: 'member',
          steps: [
            { navigate: '/' },
            { fill: { target: { role: 'textbox', name: '아이디' }, value: '{user}' } },
            { fill: { target: { role: 'textbox', name: '비밀번호' }, value: '{password}' } },
            { click: { role: 'button', name: '로그인' } },
          ],
          successText: '예약 신청',
        },
      },
    ],
  },
}
