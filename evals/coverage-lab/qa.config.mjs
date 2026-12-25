// 블랙박스 커버리지 실험실(evals/coverage-lab) 설정. 정적 서버로 띄운 가상 서비스만 대상으로 한다.
// 데이터는 브라우저 localStorage에만 있고, 검증 행마다 새 브라우저 컨텍스트라 초기화가 필요 없다.
export default {
  blackbox: {
    environments: [
      {
        name: 'local',
        baseUrl: 'http://127.0.0.1:8080/',
        dataPolicy: 'mutable',
      },
    ],
  },
}
