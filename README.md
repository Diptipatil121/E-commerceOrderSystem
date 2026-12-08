# Trailkit Supply Co.

An outdoor gear storefront built for the e-commerce order processing assessment. React 19 and Tailwind power the shop; Next.js runs the Node.js backend; Payload stores products, media, inventory claims and orders on the connected managed PostgreSQL backend.

## Run and publish

1. Open the project in Figma Make with its Payload backend connected. The managed environment supplies database, storage and staff authentication settings; there is no local database setup.
2. Use Make Preview, or run `pnpm install` and `pnpm dev` in that managed environment (Node 24.22.3+ on the 24.x line or Node 26.13.1+, with pnpm).
3. Run `pnpm exec tsc --noEmit` and `figma make verify-deploy`. Publish from Make and submit the resulting **public URL** alongside the connected **GitHub repository URL**. Neither `verify-deploy` nor Make Preview publishes a public site.

The connected catalog was seeded via Payload CLI. For an empty environment, inspect existing records to avoid duplicates, then run `pnpm exec payload createDocuments --input @seed/media.json`. Add the returned upload IDs to each matching product's `data.image` in a copy of `seed/products.json`, then create the products with `createDocuments` and verify with `findDocuments`. The seed files are not runtime fallbacks.

## Demo walkthrough

1. Filter or sort the catalog, open a product, add it to the bag, and change its quantity.
2. Use sample contact details at checkout. Choose **Decline payment** to test the failure path, then **Approve payment**. No card is needed and no money moves.
3. Open **Orders** to see purchases from this browser. Save the private tracking code to look up an individual order on another device.
4. Staff can open `/admin` and advance the order through **Paid → Packed → Shipped → Delivered**. Track it again to see the updated state.

## Implementation

- Checkout validates the input, checks active listings and current prices, and computes totals in integer USD cents on the server. Shipping is $8 below $75 and free at or above $75.
- Availability is the SKU's stock allotment minus units in committed orders. A unique lock per SKU prevents overlapping checkouts from spending the same stock. The order and its lines are the inventory commitment, so a declined or failed order does not write independent decrements. A unique hash of the tracking code makes retries idempotent. If a process terminates before releasing a lock, check that no checkout still owns it before asking an operator to remove the orphaned claim.
- Only a receipt summary is available through the 256-bit tracking code. Contact and address data are not returned by tracking. The browser stores its bag and receipt codes; the actual orders live in PostgreSQL. There are no customer accounts.
- The storefront (`/`) is request-time rendered so product edits, purchases and remaining stock appear on a fresh request. Product images are managed in Payload.
- The managed demo does not include real payments, carrier integration, tax calculation, refunds or cancellation/restocking workflows.

## Email

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Server-only Resend credential |
| `ORDER_EMAIL_FROM` | Sender mailbox on a verified Resend domain |

Set these in **Make settings → Environment variables** to enable confirmation and fulfillment emails. The app queues them in Payload and attempts delivery after the request returns. Run or schedule `pnpm exec payload jobs:run --input '{"queue":"order-email","limit":10}'` in the managed environment to retry failed deliveries and drain jobs created outside a web request. Without both variables the storefront uses on-screen receipts and does not attempt delivery.
