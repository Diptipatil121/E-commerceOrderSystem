import { connection } from 'next/server'
import { getPayload } from 'payload'
import config from '@payload-config'
import Storefront from './storefront'
import type { CatalogProduct } from '@/lib/commerce'
import { unitsSold } from '@/lib/inventory'

export const metadata = { title: 'Trailkit Supply Co. — Get out there', description: 'Field-tested essentials for the good kind of getting lost.' }

export default async function HomePage() {
  await connection()
  let products: CatalogProduct[] = []
  let unavailable = false
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({ collection: 'products', overrideAccess: false, depth: 1, pagination: false, sort: 'createdAt' })
    const sold = await unitsSold(payload, docs.map(doc => doc.id))
    products = docs.map(({ id, name, category, description, price, stock, badge, image }) => ({
      id, name, category, description, price, stock: Math.max(0, stock - (sold.get(String(id)) ?? 0)), badge,
      image: image && typeof image === 'object' && image.url ? { url: image.url, alt: image.alt } : undefined,
    }))
  } catch {
    unavailable = true
  }
  return <Storefront products={products} unavailable={unavailable} />
}
