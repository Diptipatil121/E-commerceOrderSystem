'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { categories, money, shipping, stages, type Receipt, type CatalogProduct } from '@/lib/commerce'
import { placeOrder, trackOrder } from './order-actions'

const icons = {
  mountain: 'M2 19l7-13 4 7 2-4 7 10H2Zm5-8 2 3 2-2',
  bag: 'M4 7h16l1 14H3L4 7Zm4 2V6a4 4 0 0 1 8 0v3',
  box: 'm3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10M7.5 4.5l9 5',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  close: 'm6 6 12 12M6 18 18 6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  truck: 'M2 5h12v12H2zm12 5h4l4 4v3h-8M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  shield: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5l-8-3Zm-4 10 3 3 5-6',
}
function Icon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-bold disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-700'
const primary = `${button} bg-[#263b29] text-white hover:bg-[#354e37]`
const field = 'mt-1 w-full rounded-md border border-stone-400 bg-white px-3 py-2.5 text-sm'
const labels = ['All Gear', ...categories]
type Panel = 'bag' | 'checkout' | 'orders' | 'detail'
type Saved = { code: string; reference: string }

function ProductImage({ product }: { product: CatalogProduct }) {
  const [failed, setFailed] = useState(false)
  return <div className="absolute inset-0 grid place-items-center text-[#435344]">
    {product.image && !failed ? <Image src={product.image.url} alt={product.image.alt} fill sizes="(max-width: 640px) 50vw, 330px" className="object-cover" onError={() => setFailed(true)} /> : <Icon name="mountain" size={46} />}
  </div>
}

export default function Storefront({ products, unavailable }: { products: CatalogProduct[]; unavailable: boolean }) {
  const router = useRouter()
  const [category, filter] = useState('All Gear')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [saved, setSaved] = useState<Saved[]>([])
  const [panel, setPanel] = useState<Panel | null>(null)
  const [selected, select] = useState<CatalogProduct | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [sort, setSort] = useState('featured')
  const dialog = useRef<HTMLDialogElement>(null)
  const checkoutCode = useRef('')
  useEffect(() => {
    try {
      setCart(JSON.parse(localStorage.getItem('trailkit-bag') || '{}'))
      setSaved(JSON.parse(localStorage.getItem('trailkit-orders') || '[]'))
    } catch { /* Storage is optional. */ }
  }, [])
  useEffect(() => {
    if (panel && !dialog.current?.open) dialog.current?.showModal()
    if (!panel && dialog.current?.open) dialog.current.close()
  }, [panel])
  function open(value: Panel) { setError(''); setNotice(''); setPanel(value) }
  const items = products.filter(p => cart[p.id] > 0)
  const count = items.reduce((sum, p) => sum + cart[p.id], 0)
  const subtotal = items.reduce((sum, p) => sum + p.price * cart[p.id], 0)
  const visible = products.filter(p => category === 'All Gear' || category === p.category).sort((a, b) => sort === 'low' ? a.price - b.price : sort === 'high' ? b.price - a.price : 0)
  const stale = items.some(p => cart[p.id] > p.stock)
  function saveCart(next: Record<string, number>) {
    setCart(next)
    try { localStorage.setItem('trailkit-bag', JSON.stringify(next)) } catch { /* Optional persistence. */ }
  }
  function change(p: CatalogProduct, delta: number) {
    const current = cart[p.id] ?? 0
    saveCart({ ...cart, [p.id]: delta > 0 ? Math.min(10, p.stock, current + delta) : Math.max(0, current + delta) })
    if (delta > 0) setNotice(`${p.name} added to your bag.`)
  }
  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    if (!checkoutCode.current) checkoutCode.current = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    const token = checkoutCode.current
    try {
      const result = await placeOrder({ code: token, customer: form.get('customer'), email: form.get('email'), address: form.get('address'), payment: form.get('payment'), lines: items.map(p => ({ id: p.id, price: p.price, quantity: cart[p.id] })) })
      if (!result.receipt) { setError(result.error); router.refresh(); return }
      const next = [{ code: token, reference: result.receipt.reference }, ...saved.filter(order => order.code !== token)]
      setSaved(next)
      try { localStorage.setItem('trailkit-orders', JSON.stringify(next)) } catch { /* Code remains visible. */ }
      saveCart({}); setCode(token); setReceipt(result.receipt); checkoutCode.current = ''; open('orders'); router.refresh()
    } catch { setError('Could not connect. Try again with the same checkout.') } finally { setBusy(false) }
  }
  async function lookup(token: string) {
    if (busy) return
    setBusy(true); setError(''); setReceipt(null); setCode(token)
    try {
      const result = await trackOrder(token)
      if (result.receipt) setReceipt(result.receipt)
      else setError(result.error)
    } catch { setError('Could not connect. Try again.') } finally { setBusy(false) }
  }
  const titles = { bag: 'Your bag', checkout: 'Checkout', orders: 'Your orders', detail: selected?.name ?? 'Gear details' }
  return <div className="min-h-screen bg-[#f7f6f0] text-[#202820]">
    <div className="bg-[#293b2b] px-4 py-2 text-center text-[12px] font-bold tracking-[.15em] text-[#f0e4bd]">FREE STANDARD SHIPPING ON ORDERS $75+</div>
    <header className="border-b border-[#e5e4d9] bg-[#fbfaf5]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 px-5 py-3 sm:px-10 lg:px-14">
        <a href="#" className="flex min-h-11 items-center gap-2" aria-label="Trailkit Supply Co. home"><span className="grid size-10 place-items-center rounded-md bg-[#263b29] text-[#f4d975]"><Icon name="mountain" size={26}/></span><span className="font-display text-2xl leading-[.9] font-extrabold tracking-wide">TRAILKIT<span className="mt-1 block font-sans text-[12px] font-bold tracking-[.15em]">SUPPLY CO.</span></span></a>
        <nav aria-label="Main navigation" className="order-last flex w-full justify-center gap-5 sm:order-none sm:w-auto"><a href="#shop" className="flex min-h-11 items-center text-sm font-bold hover:underline">Shop Gear</a><button onClick={() => { setReceipt(null); open('orders') }} className="flex min-h-11 items-center gap-2 text-sm font-semibold hover:underline"><Icon name="box" size={17}/> Orders</button></nav>
        <button onClick={() => open('bag')} className={`${button} border border-[#d8dbcf] bg-[#eef0e7]`}><Icon name="bag" size={18}/> Bag <span className="grid min-w-6 place-items-center rounded-full bg-[#263b29] px-1 text-[12px] text-white">{count}</span></button>
      </div>
    </header>
    <main className="mx-auto max-w-[1440px] px-5 sm:px-10 lg:px-14">
      <section className="relative isolate mt-7 overflow-hidden rounded-2xl bg-[#17291d] text-white md:mt-9">
        <Image src="/trail-hero.png" alt="" fill preload unoptimized className="-z-20 object-cover object-[64%_56%]" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#0c1912]/95 via-[#0c1912]/74 to-[#0c1912]/10" />
        <div className="max-w-xl px-6 py-12 sm:px-12 md:px-15 md:py-[62px]">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#e3c566]/60 bg-[#233322] px-3 py-1.5 text-[12px] font-bold tracking-[.16em] text-[#f4d975]"><Icon name="mountain" size={15}/> THE OUTDOOR COLLECTION</div>
          <h1 className="font-display text-[clamp(4rem,8vw,7rem)] leading-[.83] font-extrabold tracking-[-.025em] uppercase">Get out<br/><span className="text-[#f4d36d]">there.</span></h1>
          <p className="mt-5 max-w-sm text-base leading-relaxed text-[#f7f4e8]">Field-tested essentials for the good kind of getting lost. Pack light, go far, and make it count.</p>
          <a href="#shop" className={`${button} mt-6 bg-[#f4d36d] text-[#232a1d] hover:bg-[#ffe593]`}>Explore the gear <Icon name="arrow" size={18}/></a>
        </div>
      </section>
      <section id="shop" className="scroll-mt-5 pt-10 pb-12">
        <p className="mb-1 text-[12px] font-bold tracking-[.2em] text-[#52664f]">THE GEAR SHOP</p>
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-5xl leading-none font-extrabold uppercase sm:text-6xl">Shop the essentials.</h2><p className="mt-2 text-sm text-[#4c574b]">Reliable gear for wherever the trail takes you.</p></div>
          <label className="flex min-h-11 items-center gap-2 text-sm text-[#485349]">Sort by <select className="min-h-11 rounded-md border border-[#d4d7ca] bg-[#fbfaf5] px-2 font-bold" value={sort} onChange={e => setSort(e.target.value)}><option value="featured">Featured</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-b border-[#dedfd4] pb-4" aria-label="Filter gear">
          {labels.map(label => <button key={label} aria-pressed={label === category} onClick={() => filter(label)} className={`${button} rounded-full border ${label === category ? 'border-[#263b29] bg-[#263b29] text-white' : 'border-[#d8dbcf] bg-[#fbfaf5] hover:bg-[#eaede2]'}`}>{label}</button>)}
          <span className="ml-auto text-sm text-[#4c574b]">{visible.length} {visible.length === 1 ? 'product' : 'products'}</span>
        </div>
        {visible.length === 0 && <p className="mt-5 rounded-xl border border-[#dedfd4] bg-[#fbfaf5] p-6 text-sm">{unavailable ? 'The catalog is temporarily unavailable. Please refresh and try again.' : 'No gear in this collection right now.'}</p>}
        <div className="mt-5 grid grid-cols-1 gap-4 min-[430px]:grid-cols-2 lg:grid-cols-4">
          {visible.map(p => <article key={p.id} className="overflow-hidden rounded-xl border border-[#e2e0d4] bg-[#fbfaf5]">
            <button aria-label={`View ${p.name}`} className="relative block aspect-[1.5] w-full bg-[#e7e5d9]" onClick={() => { select(p); open('detail') }}><ProductImage product={p}/>{p.badge && <span className="absolute top-3 left-3 rounded-sm bg-[#f2d678] px-2 py-1 text-[12px] font-bold uppercase tracking-wide text-[#2c2c1e]">{p.badge}</span>}</button>
            <div className="p-4"><div className="text-[12px] font-bold uppercase tracking-wider text-[#53664f]">{p.category}</div><h3 className="mt-1 font-display text-2xl font-bold leading-tight"><button className="min-h-11 text-left hover:underline" onClick={() => { select(p); open('detail') }}>{p.name}</button></h3>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-1 text-sm"><strong>{money(p.price)}</strong><span className="text-[#4e604d]">{p.stock ? `${p.stock} in stock` : 'Sold out'}</span></div>
              <button disabled={p.stock <= (cart[p.id] ?? 0) || (cart[p.id] ?? 0) >= 10} className={`${primary} w-full`} onClick={() => change(p, 1)}><Icon name="plus" size={17}/>{!p.stock ? 'Sold out' : (cart[p.id] ?? 0) >= Math.min(p.stock, 10) ? 'Bag limit reached' : 'Add to bag'}</button>
            </div>
          </article>)}
        </div>
      </section>
    </main>
    <footer className="border-t border-[#dfe3d6] bg-[#edf0e7]"><div className="mx-auto flex max-w-[1440px] flex-wrap justify-between gap-4 px-5 py-6 text-sm font-semibold sm:px-10 lg:px-14"><span className="flex items-center gap-2"><Icon name="truck"/> Free shipping from $75</span><span className="flex items-center gap-2"><Icon name="shield"/> Demo checkout · No real charges</span><span className="flex items-center gap-2"><Icon name="mountain"/> Trailkit Supply Co.</span></div></footer>
    <span role="status" className="sr-only">{notice}</span>
    <dialog ref={dialog} aria-labelledby="panel-title" onClose={() => { setPanel(null); setError('') }} onCancel={event => { if (busy) event.preventDefault() }} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-lg overflow-auto bg-[#fbfaf5] p-5 text-[#202820] shadow-2xl backdrop:bg-black/55 sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-3 border-b border-stone-200 pb-3"><h2 id="panel-title" className="font-display text-4xl font-extrabold uppercase">{panel && titles[panel]}</h2><button disabled={busy} aria-label="Close panel" className={`${button} bg-[#edf0e7]`} onClick={() => dialog.current?.close()}><Icon name="close"/></button></div>
      {error && <p role="alert" className="mb-4 rounded-md bg-red-50 p-3 text-sm font-semibold text-red-900">{error}</p>}
      {panel === 'detail' && selected && <div className="space-y-4"><div className="relative aspect-[1.5] overflow-hidden rounded-lg bg-[#e7e5d9]"><ProductImage key={selected.id} product={selected}/></div><p className="text-sm">{selected.description}</p><p className="text-sm font-bold">{money(selected.price)} · {selected.stock} in stock</p><button className={primary} disabled={(cart[selected.id] ?? 0) >= Math.min(selected.stock, 10)} onClick={() => change(selected, 1)}>Add to bag</button><button className={`${button} ml-2 border border-stone-300`} onClick={() => open('bag')}>View bag</button><p className="text-sm" role="status">{notice}</p></div>}
      {panel === 'bag' && <div className="space-y-4">
        {!items.length && <p className="text-sm">Your bag is empty. Find something for your next trip.</p>}
        {items.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3"><div><div className="font-bold">{p.name}</div><div className="text-sm">{money(p.price)} each · {p.stock} available</div></div><div className="flex items-center gap-2"><button aria-label={`Remove one ${p.name}`} className={`${button} bg-[#edf0e7]`} onClick={() => change(p, -1)}><Icon name="minus" size={16}/></button><span>{cart[p.id]}</span><button aria-label={`Add one ${p.name}`} className={`${button} bg-[#edf0e7]`} disabled={cart[p.id] >= Math.min(10,p.stock)} onClick={() => change(p, 1)}><Icon name="plus" size={16}/></button></div></div>)}
        {stale && <p className="text-sm text-red-900">Stock changed. Reduce the quantity to continue.</p>}
        {!!items.length && <><p className="flex justify-between text-sm"><span>Subtotal</span><strong>{money(subtotal)}</strong></p><p className="flex justify-between text-sm"><span>Standard shipping</span><strong>{shipping(subtotal) ? money(shipping(subtotal)) : 'Free'}</strong></p><button disabled={stale} className={`${primary} w-full`} onClick={() => open('checkout')}>Checkout · {money(subtotal + shipping(subtotal))}<Icon name="arrow" size={18}/></button></>}
      </div>}
      {panel === 'checkout' && <form className="space-y-4" onSubmit={checkout}>
        <p className="rounded-md bg-[#edf0e7] p-3 text-sm">This is a demo checkout. No card details or real charges. Use sample contact and shipping details.</p>
        <label className="block text-sm font-bold">Full name<input className={field} name="customer" required maxLength={100} autoComplete="name"/></label>
        <label className="block text-sm font-bold">Email<input className={field} name="email" required type="email" maxLength={254} autoComplete="email"/></label>
        <label className="block text-sm font-bold">Shipping address<textarea className={field} name="address" required minLength={8} maxLength={300} rows={3} autoComplete="street-address"/></label>
        <label className="block text-sm font-bold">Simulated payment<select name="payment" className={field}><option value="approve">Approve payment</option><option value="decline">Decline payment</option></select></label>
        <button disabled={busy || stale || !items.length} className={`${primary} w-full`}>{busy ? 'Processing…' : `Place demo order · ${money(subtotal + shipping(subtotal))}`}</button>
        <button type="button" disabled={busy} onClick={() => open('bag')} className={`${button} w-full border border-stone-300`}>Back to bag</button>
      </form>}
      {panel === 'orders' && <div className="space-y-5">
        {saved.length > 0 && <div><h3 className="font-bold">Orders from this browser</h3><ul className="mt-2 space-y-2">{saved.map(order => <li key={order.code}><button disabled={busy} className={`${button} w-full justify-between border border-stone-300`} onClick={() => lookup(order.code)}>{order.reference}<Icon name="arrow" size={17}/></button></li>)}</ul></div>}
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); void lookup(String(new FormData(e.currentTarget).get('code')).trim()) }}>
          <label className="block text-sm font-bold">Private tracking code<input key={code} name="code" defaultValue={code} className={field} required maxLength={64} autoComplete="off" spellCheck={false} /></label><p className="text-sm text-[#4c574b]">Keep your code to track this order from another device.</p><button disabled={busy} className={primary}>{busy ? 'Checking…' : 'Track order'}</button>
        </form>
        {receipt && <div className="space-y-3 rounded-lg border border-stone-300 p-4" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{receipt.reference}</strong><span className="rounded-full bg-[#e2ebd9] px-3 py-1 text-sm font-bold">{receipt.status}</span></div>
          <p className="text-sm">{new Date(receipt.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })} · Simulated payment</p>
          <ol className="grid grid-cols-2 gap-2 text-sm">{stages.map((status, index) => <li key={status} aria-current={receipt.status === status ? 'step' : undefined} className={index <= stages.indexOf(receipt.status) ? 'font-bold text-[#263b29]' : 'text-[#53594f]'}>{index + 1}. {status}</li>)}</ol>
          <ul className="space-y-1 border-t border-stone-200 pt-3 text-sm">{receipt.lines.map((line, i) => <li key={i} className="flex justify-between gap-3"><span>{line.quantity} × {line.name}</span><span>{money(line.price * line.quantity)}</span></li>)}</ul>
          <p className="flex justify-between border-t border-stone-200 pt-3 text-sm font-bold"><span>Total</span><span>{money(receipt.total)}</span></p>
        </div>}
      </div>}
    </dialog>
  </div>
}
