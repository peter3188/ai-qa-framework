// Static guide pages rendered by the server (full page loads, so a wrong link is a real 404).
const PAGES: Record<string, { title: string; body: string }> = {
  shipping: {
    title: '배송 안내',
    body: '상품 합계 30,000원 이상이면 무료 배송, 그 미만은 배송비 3,000원입니다.',
  },
  terms: { title: '이용약관', body: '이 상점은 프레임워크 검증용 샘플이며 실제 거래가 없습니다.' },
}

const page = (title: string, body: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body><main><h1>${title}</h1><p>${body}</p><p><a href="/">상품 목록으로</a></p></main></body></html>`

export default defineEventHandler((event) => {
  const found = PAGES[getRouterParam(event, 'name') ?? '']
  setResponseHeader(event, 'content-type', 'text/html; charset=utf-8')
  if (!found) {
    setResponseStatus(event, 404)
    return page('페이지를 찾을 수 없습니다', '주소를 확인해 주세요.')
  }
  return page(found.title, found.body)
})
