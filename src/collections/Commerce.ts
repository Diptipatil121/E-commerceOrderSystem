import { randomUUID } from 'node:crypto'
import { after } from 'next/server.js'
import { APIError, type Access, type CollectionConfig, type FieldAccess, type TaskConfig } from 'payload'
import { categories, stages, shipping } from '@/lib/commerce'
import { unitsSold } from '@/lib/inventory'

const staff: Access = ({ req }) => req.user?.collection === 'admins'
const system: FieldAccess = ({ req }) => req.context.checkout === true
const immutable: FieldAccess = () => false
const wholeNumber = (min: number, max: number) => (value?: number | null) =>
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max) || `Enter a whole number from ${min} to ${max}.`

export const Products: CollectionConfig = {
  slug: 'products',
  admin: { group: 'Commerce', useAsTitle: 'name', defaultColumns: ['name', 'category', 'price', 'stock', 'active'] },
  access: { read: ({ req }) => req.user?.collection === 'admins' || { active: { equals: true } }, create: staff, update: staff, delete: () => false },
  hooks: { beforeChange: [({ data }) => ({ ...data, revision: randomUUID() })] },
  fields: [
    { name: 'name', type: 'text', required: true, maxLength: 100 },
    { name: 'slug', type: 'slug', useAsSlug: 'name' },
    { name: 'description', type: 'textarea', required: true, maxLength: 1000 },
    { name: 'category', type: 'select', options: [...categories], required: true },
    { name: 'price', type: 'number', label: 'Price (USD cents)', required: true, min: 1, max: 1000000, validate: wholeNumber(1, 1000000) },
    { name: 'stock', type: 'number', label: 'Stock allotment', admin: { description: 'Total units provisioned for this SKU, including units already sold. To restock, add units to this number.' }, required: true, min: 0, max: 1000000, validate: wholeNumber(0, 1000000) },
    { name: 'image', type: 'upload', relationTo: 'media' },
    { name: 'badge', type: 'text', maxLength: 30 },
    { name: 'active', type: 'checkbox', defaultValue: true, index: true },
    { name: 'revision', type: 'text', access: { create: immutable, update: immutable, read: immutable }, admin: { hidden: true } },
  ],
}

// A unique product key serializes checkouts that overlap on any SKU.
export const InventoryClaims: CollectionConfig = {
  slug: 'inventory-claims',
  admin: { hidden: true },
  access: { read: staff, create: () => false, update: () => false, delete: () => false },
  fields: [{ name: 'key', type: 'text', required: true, unique: true }],
}

export const orderEmail: TaskConfig<'orderEmail'> = {
  slug: 'orderEmail',
  retries: 3,
  inputSchema: [
    { name: 'email', type: 'email', required: true },
    { name: 'reference', type: 'text', required: true },
    { name: 'status', type: 'text', required: true },
  ],
  handler: async ({ input, job }) => {
    const key = process.env.RESEND_API_KEY
    const from = process.env.ORDER_EMAIL_FROM
    if (!key || !from) throw new Error('Email delivery is not configured')
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `trailkit-order-${job.id}` },
      body: JSON.stringify({ from, to: [input.email], subject: `Trailkit order ${input.reference}: ${input.status}`, text: `Your Trailkit order ${input.reference} is ${input.status.toLowerCase()}. View the latest status in the storefront’s Orders panel. This is a demo order and no real payment was collected.` }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`Email provider returned ${response.status}`)
    return { output: {} }
  },
}

export const Orders: CollectionConfig = {
  slug: 'orders',
  admin: { group: 'Commerce', useAsTitle: 'reference', defaultColumns: ['reference', 'status', 'total', 'createdAt'] },
  access: {
    create: ({ req }) => req.context.checkout === true,
    read: ({ req }) => req.user?.collection === 'admins' || (typeof req.context.receiptHash === 'string' ? { receiptHash: { equals: req.context.receiptHash } } : false),
    update: staff,
    delete: () => false,
  },
  fields: [
    { name: 'reference', type: 'text', required: true, unique: true, access: { create: system, update: immutable } },
    { name: 'receiptHash', type: 'text', required: true, unique: true, access: { create: system, update: immutable, read: immutable }, admin: { hidden: true } },
    { name: 'customer', type: 'text', required: true, maxLength: 100, access: { create: system, update: immutable } },
    { name: 'email', type: 'email', required: true, access: { create: system, update: immutable } },
    { name: 'address', type: 'textarea', required: true, maxLength: 300, access: { create: system, update: immutable } },
    { name: 'status', type: 'select', options: [...stages], defaultValue: 'Paid', required: true, access: { create: system } },
    { name: 'total', type: 'number', required: true, access: { create: system, update: immutable } },
    { name: 'lines', type: 'array', required: true, minRows: 1, maxRows: 20, access: { create: system, update: immutable }, fields: [
      { name: 'product', type: 'relationship', relationTo: 'products', required: true },
      { name: 'name', type: 'text', required: true },
      { name: 'price', type: 'number', required: true },
      { name: 'quantity', type: 'number', required: true, min: 1, max: 10, validate: wholeNumber(1, 10) },
    ] },
  ],
  hooks: {
    beforeChange: [async ({ data, originalDoc, operation, req }) => {
      if (operation === 'update') {
        if (data.status && data.status !== originalDoc.status && stages.indexOf(data.status) !== stages.indexOf(originalDoc.status) + 1) {
          throw new APIError('Advance fulfillment one step at a time.', 400, undefined, true)
        }
        return data
      }
      if (req.context.checkout !== true || data.status !== 'Paid') throw new APIError('Checkout unavailable.', 503, undefined, true)
      let subtotal = 0
      const ids = new Set()
      const lockIds = req.context.inventoryLocks
      if (!(lockIds instanceof Set) || !Array.isArray(data.lines)) throw new APIError('Checkout unavailable.', 503, undefined, true)
      const sold = await unitsSold(req.payload, data.lines.map(line => line.product))
      for (const line of data.lines) {
        if (ids.has(line.product) || !lockIds.has(String(line.product)) || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 10) throw new APIError('Invalid cart.', 400, undefined, true)
        ids.add(line.product)
        const product = await req.payload.findByID({ collection: 'products', id: line.product, req, depth: 0, overrideAccess: true })
        if (!product.active || product.stock - (sold.get(String(product.id)) ?? 0) < line.quantity || product.price !== line.price) {
          throw new APIError('Stock or pricing changed. Review your bag and try again.', 409, undefined, true)
        }
        line.name = product.name
        subtotal += product.price * line.quantity
      }
      data.total = subtotal + shipping(subtotal)
      return data
    }],
    afterChange: [async ({ doc, previousDoc, operation, req }) => {
      if ((operation === 'create' || doc.status !== previousDoc?.status) && process.env.RESEND_API_KEY && process.env.ORDER_EMAIL_FROM) {
        const { payload } = req
        let jobId: string | number
        try {
          const job = await payload.jobs.queue({ task: 'orderEmail', queue: 'order-email', input: { email: doc.email, reference: doc.reference, status: doc.status }, req })
          jobId = job.id
        } catch {
          payload.logger.warn('Could not queue a Trailkit order email')
          return doc
        }
        try {
          after(async () => {
            try {
              await payload.jobs.run({ queue: 'order-email', where: { id: { equals: jobId } }, limit: 1, overrideAccess: true, silent: true })
            } catch {
              payload.logger.warn('Trailkit email worker could not start; job remains queued')
            }
          })
        } catch {
          // CLI changes have no Next.js request context; the worker drains them.
        }
      }
      return doc
    }],
  },
}
