import { describe, expect, it } from 'vitest'
import {
  extractComponentTags,
  extractIdentifiers,
  extractImports,
  extractTemplateIdentifiers,
  parseComponentsDts,
  parseImportsDts,
  parseTsconfigPaths,
  requirementIdsIn,
  splitVue,
} from '../src/index.ts'

describe('extractImports', () => {
  it('finds static, side-effect, re-export, type, dynamic and mock imports', () => {
    const source = [
      "import { a } from './a'",
      "import type { T } from '~/utils/t'",
      "export { b } from '../b'",
      "export * from './star'",
      "import './side.css'",
      'const lazy = await import("./lazy")',
      "vi.mock('../mocked')",
      'import {',
      '  multi,',
      "} from '@x/lib'",
    ].join('\n')

    expect(extractImports(source).sort()).toEqual(
      ['../b', '../mocked', './a', './lazy', './side.css', './star', '@x/lib', '~/utils/t'].sort(),
    )
  })

  it('ignores imports inside comments but keeps URLs in strings intact', () => {
    const source = [
      "// import { no } from './line-comment'",
      "/* import x from './block-comment' */",
      "const url = 'https://example.com/a' // trailing comment",
      "import { yes } from './real'",
    ].join('\n')

    expect(extractImports(source)).toEqual(['./real'])
  })
})

describe('extractIdentifiers', () => {
  it('returns identifiers outside strings and comments', () => {
    const ids = extractIdentifiers("const t = useCart() // useState\nconst s = 'formatKrw'")
    expect([...ids]).toEqual(['const', 't', 'useCart', 's'])
  })
})

describe('Vue SFC scanning', () => {
  const sfc = [
    '<script setup lang="ts">',
    "import { f } from '~/utils/cart'",
    'const x = useCart()',
    '</script>',
    '<template>',
    '  <main>',
    '    <CartItemRow :item="i" @update:quantity="(v) => setQuantity(i.id, v)" />',
    '    <lazy-price-tag v-if="visible" />',
    '    <div class="plain">{{ formatKrw(total) }}</div>',
    '  </main>',
    '</template>',
  ].join('\n')
  const { script, template } = splitVue(sfc)

  it('splits script and template', () => {
    expect(script).toContain("import { f } from '~/utils/cart'")
    expect(template).toContain('<CartItemRow')
  })

  it('normalizes component tags and strips the Lazy prefix', () => {
    expect([...extractComponentTags(template)].sort()).toEqual(
      ['CartItemRow', 'LazyPriceTag', 'PriceTag'].sort(),
    )
  })

  it('finds identifiers in bindings, events and interpolations, not in plain attributes', () => {
    const ids = extractTemplateIdentifiers(template)
    expect([...ids]).toEqual(
      expect.arrayContaining(['setQuantity', 'visible', 'formatKrw', 'total']),
    )
    expect(ids.has('plain')).toBe(false)
  })

  it('handles files without a template or script', () => {
    expect(splitVue('<template><p /></template>').script).toBe('')
    expect(splitVue('<script>const a = 1</script>').template).toBe('')
  })
})

describe('Nuxt generated types', () => {
  const nuxtDir = '/repo/apps/web/.nuxt'

  it('maps auto-imported project symbols to files and skips Nuxt internals', () => {
    const map = parseImportsDts(
      [
        "export { useState, clearNuxtState } from '#app/composables/state';",
        "export { useCart } from '../app/composables/useCart';",
        "export { MIN_QUANTITY, type CartItem, default as cart } from '../app/utils/cart';",
        "export { x } from '../../../node_modules/some-lib';",
      ].join('\n'),
      nuxtDir,
    )

    expect(Object.fromEntries(map)).toEqual({
      useCart: '/repo/apps/web/app/composables/useCart',
      MIN_QUANTITY: '/repo/apps/web/app/utils/cart',
      CartItem: '/repo/apps/web/app/utils/cart',
      cart: '/repo/apps/web/app/utils/cart',
    })
  })

  it('maps global components (including Lazy variants) and skips node_modules', () => {
    const map = parseComponentsDts(
      [
        'export const CartItemRow: typeof import("../app/components/CartItemRow.vue")[\'default\']',
        'export const NuxtPage: typeof import("../../../node_modules/nuxt/dist/pages/runtime/page")[\'default\']',
        'export const LazyCartItemRow: LazyComponent<typeof import("../app/components/CartItemRow.vue")[\'default\']>',
      ].join('\n'),
      nuxtDir,
    )

    expect(Object.fromEntries(map)).toEqual({
      CartItemRow: '/repo/apps/web/app/components/CartItemRow.vue',
      LazyCartItemRow: '/repo/apps/web/app/components/CartItemRow.vue',
    })
  })

  it('reads path aliases, longest key first, skipping node_modules targets', () => {
    const aliases = parseTsconfigPaths(
      JSON.stringify({
        compilerOptions: {
          paths: {
            '~': ['../app'],
            '~/*': ['../app/*'],
            '~~/*': ['../*'],
            nuxt: ['../../../node_modules/nuxt'],
          },
        },
      }),
      nuxtDir,
    )

    expect(aliases).toEqual([
      { key: '~~', prefix: true, target: '/repo/apps/web' },
      { key: '~', prefix: false, target: '/repo/apps/web/app' },
      { key: '~', prefix: true, target: '/repo/apps/web/app' },
    ])
  })
})

describe('requirementIdsIn', () => {
  it('collects REQ ids from tags anywhere in a spec', () => {
    const ids = requirementIdsIn("test('a', { tag: ['@REQ-001:AC1', '@REQ-002'] })\n// REQ-003")
    expect([...ids]).toEqual(['REQ-001', 'REQ-002', 'REQ-003'])
  })
})
