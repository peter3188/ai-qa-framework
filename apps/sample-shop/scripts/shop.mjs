// Test-API client of the sample shop, used by the evaluation (evals/blackbox/faults.yaml):
//   node scripts/shop.mjs reset
//   node scripts/shop.mjs faults F01,F07 [seed]     (empty list = no faults)
// The shop must run with SHOP_TEST_API=1. SHOP_URL defaults to http://localhost:3200.
const base = process.env.SHOP_URL ?? 'http://localhost:3200'
const [command, list = '', seed = '1'] = process.argv.slice(2)

async function call(method, path, body) {
  const response = await fetch(new URL(path, base), {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status}`)
  return response.json()
}

if (command === 'reset') {
  await call('POST', '/api/_test/reset')
} else if (command === 'faults') {
  const faults = list.split(',').filter(Boolean)
  const result = await call('PUT', '/api/_test/faults', { faults, seed: Number(seed) })
  console.log(`faults: ${result.faults.join(',') || '(none)'} seed ${result.seed}`)
} else {
  console.error('usage: node scripts/shop.mjs reset | faults <F01,F02> [seed]')
  process.exit(2)
}
