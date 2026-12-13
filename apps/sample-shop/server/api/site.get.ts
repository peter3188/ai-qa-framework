// Footer links, served like a CMS setting.
import { fault } from '../lib/faults'

export default defineEventHandler(() => ({
  links: [
    { label: '배송 안내', href: fault('F04') ? '/guide/shipping-info' : '/guide/shipping' },
    { label: '이용약관', href: '/guide/terms' },
  ],
}))
