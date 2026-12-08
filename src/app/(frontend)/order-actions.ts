'use server'

import { createHash } from 'node:crypto'
import { APIError, getPayload } from 'payload'
import config from '@payload-config'
import type { InventoryClaim, Order, Product } from '@/payload-types'
import type { Receipt } from '@/lib/commerce'

const validCode = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const summary = (order: Order): Receipt => ({
  reference: order.reference, status: order.status, createdAt: order.createdAt, total: order.total,
  lines: order.lines.map(({ name, quantity, price }) => ({ name, quantity, price })),
})
type OrderResult = { receipt: Receipt; error?: never } | { error: string; receipt?: never }

export async function trackOrder(code: unknown): Promise<OrderResult> {
  if (!validCode(code)) return { error: 'Enter a valid tracking code.' } as const
  try {
    const payload = await getPayload({ config })
    const receiptHash = hash(code)
    const { docs } = await payload.find({
      collection: 'orders', context: { receiptHash }, overrideAccess: false, depth: 0, limit: 1,
      select: { reference: true, status: true, createdAt: true, total: true, lines: { name: true, quantity: true, price: true } },
    })
    return docs[0] ? { receipt: summary(docs[0] as Order) } as const : { error: 'No order found for this tracking code.' } as const
  } catch {
    return { error: 'Tracking is temporarily unavailable.' } as const
  }
}

export async function placeOrder(input: { code: unknown; customer: unknown; email: unknown; address: unknown; payment: unknown; lines: unknown }): Promise<OrderResult> {
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
  const code = input?.code
  const customer = text(input?.customer)
  const email = text(input?.email)
  const address = text(input?.address)
  const lines = input?.lines
  if (!validCode(code) || !customer || customer.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || address.length < 8 || address.length > 300) {
    return { error: 'Check your name, email and shipping address.' } as const
  }
  if (!Array.isArray(lines) || !lines.length || lines.length > 20 || !lines.every(line =>
    line && ((typeof line.id === 'string' && line.id.length > 0 && line.id.length <= 100) || Number.isSafeInteger(line.id))
    && Number.isSafeInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 10 && Number.isSafeInteger(line.price),
  ) || new Set(lines.map(line => String(line.id))).size !== lines.length) {
    return { error: 'Review the items and quantities in your bag.' } as const
  }
  const previous = await trackOrder(code)
  if (previous.receipt) return previous
  if (input.payment === 'decline') return { error: 'Demo payment declined. No order was placed and stock was not changed.' } as const
  if (input.payment !== 'approve') return { error: 'Choose a demo payment result.' } as const
  const receiptHash = hash(code)
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({ collection: 'products', overrideAccess: false, where: { id: { in: lines.map(line => line.id) } }, pagination: false, depth: 0 })
    const snapshots = docs.sort((a, b) => String(a.id).localeCompare(String(b.id))).map((product: Product) => {
      const line = lines.find(item => String(item.id) === String(product.id))
      return { product: product.id, name: product.name, price: line.price as number, quantity: line.quantity as number }
    })
    if (snapshots.length !== lines.length) return { error: 'One or more products are no longer available.' } as const
    const locks: InventoryClaim[] = []
    try {
      for (const row of snapshots) {
        try {
          locks.push(await payload.create({ collection: 'inventory-claims', overrideAccess: true, depth: 0, data: { key: String(row.product) } }))
        } catch {
          throw new APIError('Another checkout may be using this stock. Try again in a moment.', 409, undefined, true)
        }
      }
      const order = await payload.create({
        collection: 'orders', overrideAccess: false, depth: 0,
        context: { checkout: true, receiptHash, inventoryLocks: new Set(locks.map(lock => lock.key)) },
        data: { reference: `TK-${receiptHash.slice(0, 12).toUpperCase()}`, receiptHash, customer, email, address, status: 'Paid', total: 0, lines: snapshots },
      })
      return { receipt: summary(order) } as const
    } finally {
      await Promise.allSettled(locks.map(async lock => {
        try {
          await payload.delete({ collection: 'inventory-claims', id: lock.id, depth: 0, overrideAccess: true })
        } catch {
          payload.logger.warn('Could not release a Trailkit inventory lock')
        }
      }))
    }
  } catch (error) {
    const retry = await trackOrder(code)
    if (retry.receipt) return retry
    if (error instanceof APIError && [409, 503].includes(error.status)) return { error: error.message }
    console.warn('Trailkit checkout failed', {
      type: error instanceof Error ? error.name : 'Unknown',
      status: error instanceof APIError ? error.status : undefined,
    })
    return { error: 'Checkout could not finish. Refresh stock and try again.' }
  }
}
