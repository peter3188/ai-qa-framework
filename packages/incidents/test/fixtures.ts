/** Builds incident documents for tests. */
export function incidentDoc(
  front: Record<string, string> = {},
  sections: Record<string, string> = {},
): string {
  const data = {
    id: 'INC-2026-001',
    title: 'Decimal quantity accepted',
    severity: 'sev2',
    status: 'resolved',
    occurredAt: '2026-03-02',
    requirements: '[REQ-001]',
    components: '[apps/web/app/composables/useCart.ts]',
    ...front,
  }
  const body = {
    증상: 'Cart total showed 2.5 items.',
    '재현 절차': '1. Add an item\n2. Type 2.5 as quantity',
    '기대 동작': '- Decimal quantities are rejected\n- The previous quantity is kept',
    '근본 원인': 'Number() was used without an integer check.',
    '재발 방지': 'Regression test tagged @INC-2026-001.',
    ...sections,
  }
  return [
    '---',
    ...Object.entries(data)
      .filter(([, v]) => v !== '')
      .map(([k, v]) => `${k}: ${v}`),
    '---',
    '',
    ...Object.entries(body)
      .filter(([, v]) => v !== '')
      .flatMap(([k, v]) => [`## ${k}`, '', v, '']),
  ].join('\n')
}
