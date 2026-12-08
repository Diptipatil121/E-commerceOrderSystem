export const categories = ['Packs', 'Camp Kitchen', 'Shelter', 'Accessories'] as const
export const stages = ['Paid', 'Packed', 'Shipped', 'Delivered'] as const
export const shipping = (subtotal: number) => subtotal >= 7500 ? 0 : 800
export const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)
export type CatalogProduct = {
  id: string | number
  name: string
  category: typeof categories[number]
  description: string
  price: number
  stock: number
  badge?: string | null
  image?: { url: string; alt: string }
}
export type Receipt = {
  reference: string
  status: typeof stages[number]
  createdAt: string
  total: number
  lines: { name: string; quantity: number; price: number }[]
}
