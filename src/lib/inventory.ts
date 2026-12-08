import type { Payload } from 'payload'
import type { Product } from '@/payload-types'

// Orders are the committed sales ledger. An order and all of its line items
// are one write; there are no separate stock decrements to undo on failure.
export async function unitsSold(payload: Payload, ids: Product['id'][]) {
  const sold = new Map<string, number>()
  if (!ids.length) return sold
  const selected = new Set(ids.map(String))
  let page = 1
  while (true) {
    const batch = await payload.find({
      collection: 'orders', overrideAccess: true, depth: 0, limit: 100, page, sort: 'id',
      where: { 'lines.product': { in: ids } },
      select: { lines: { product: true, quantity: true } },
    })
    for (const order of batch.docs) {
      for (const { product, quantity } of order.lines ?? []) {
        const id = String(typeof product === 'object' ? product.id : product)
        if (selected.has(id)) sold.set(id, (sold.get(id) ?? 0) + quantity)
      }
    }
    if (!batch.hasNextPage) return sold
    page += 1
  }
}
