# Merchant's Ledger API — sandbox prototype

Separate in-person ledger for Lace & Leather Arcane. Existing website checkout, shipping, and production webhooks are not changed.

## Run and test

- Node 22.13+; run `npm install`, then `npm test`.
- Set Railway service root to `merchant-api` and start with `npm start` after testing.
- Attach a dedicated persistent volume and set `MERCHANT_DB_PATH` to a file on that volume. Use a single service replica with this SQLite implementation; never share its SQLite file between hosts.
- The service can boot in a locked staging state with only `MERCHANT_DB_PATH` set; `/health` is accessible but no merchant or payment operations are allowed. To enable sandbox payment testing, configure `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`, `MERCHANT_API_TOKEN` (32+ characters), and `MERCHANT_RETURN_URL` (HTTPS) in the service secret/configuration settings. No secret belongs in Git or frontend code. Live and full-access Stripe keys are rejected deliberately. Use only a restricted sandbox key with Checkout Sessions write and Payment Intents read. Keep the key and webhook signing secret in Railway sealed variables, never Git or chat. Missing authentication configuration locks all merchant operations; missing Stripe sandbox configuration disables card sales and webhooks.
- Merchant authorization uses the existing Supabase Auth project: `MERCHANT_SUPABASE_URL`, `MERCHANT_SUPABASE_PUBLISHABLE_KEY` and `MERCHANT_ALLOWED_USER_IDS` (one or two specific comma-separated Supabase user UUIDs). Every protected operation verifies the bearer JWT with the Auth server and checks the explicit allowlist. No Supabase service-role key, brand role grant, or new database table is required. Do not configure `MERCHANT_API_TOKEN` together with Supabase auth. The token is for local test clients only; never put it in the browser. The same-origin sandbox register at / signs in directly to the Auth provider using the publishable key, verifies /auth/me, and loads the protected catalog. Credentials and sessions are not saved locally; the UI signs out when the access token expires. The authenticated register supports explicit test events, event stock, atomic cash sales, and recent-sale reporting. QR Checkout becomes available when all three sandbox Stripe variables are configured. Tap to Pay remains disabled in the UI. No passwords or access tokens are stored locally; a noncredential, per-user pending cash or QR request may remain in tab session storage for safe recovery after an interrupted response.
- Register the sandbox webhook for Checkout completed, async payment succeeded, async payment failed, and session expiration. The verified webhook finalizes paid sessions, releases expired sessions and releases verified async failures only when the payment intent is no longer processing. An authenticated operator can request cancellation through Stripe. Uncertain provider status keeps stock reserved; manual reconciliation is still required for unresolved edge cases, refunds, disputes and old unbound checkout attempts.

## API (sandbox, owner authentication required except health and signed webhook)

All prices, totals and stock are calculated on the server in integer cents. `POST /events` requires an explicit test tax rate in basis points and actual per-event stock, with each SKU as `{qty,price}`. Missing SKU stock starts at zero; inventory targets are not on-hand counts.

- `GET /health`, `GET /auth/me`, `GET /catalog`
- `GET /events`: list sandbox events.
- `GET /events/:id/snapshot`: consistent stock, summary report, and up to 100 recent paid sales.
- `POST /cash-sales`: atomic sandbox cash recording with `{event_id,request_id,items,expected_total_cents,tendered_cents}`. The authenticated operator ID, cash tendered, and change are recorded. Retry the identical request ID and payload to recover the same receipt after an interrupted response.
- `POST /events`: `{id,name,rate_bps,stock}`; `GET /events/:id/inventory` and `/report`
- `POST /sales`: `{event_id,request_id,method,items:[{sku,qty}]}`; returns pending sale; retries with the same exact cart are idempotent.
- `POST /sales/:id/cash`: `{tendered_cents}`; record operator-confirmed cash and calculate change.
- `POST /qr-sales`: atomically reserve stock and check expected total, then create or recover the matching hosted Stripe Checkout session and local PNG QR code. Reuse the identical request ID after an interrupted response.
- `POST /sales/:id/qr`: recover an existing pending sandbox Checkout session.
- `POST /sales/:id/qr-cancel`: expire the provider session first and release only verified expired stock.
- `GET /checkout-return`: public generic customer return page; no state change or claim of payment.
- `POST /stripe/webhook`: verify Stripe signature and test mode; finalize qualifying paid merchant sessions only.
- `POST /sales/:id/tap`: `{payment_intent_id}`; verify a manually identified succeeded sandbox card-present payment with matching amount and time. No remote control of the Stripe Terminal mobile app, automatic matching, or native Tap to Pay SDK integration is implemented.
- `POST /sales/:id/cancel`: cancel pending cash only; card sales require provider-side verification before releasing stock.

Before launch: verify real event-specific tax treatment/registration and replace the sandbox tax line handling; wire the authenticated register to Tap to Pay, reconciliation, receipts and export operations; test against an isolated Stripe sandbox; reconcile expired/failed payments, refunds and disputes; verify Tap to Pay matching with the intended Stripe location and selected payment; plan backups and recovery. Test event stock and sales are not connected to the online store or Studio accounting/inventory. Before live use, agree on a stock synchronization/reconciliation strategy, sale corrections, tax treatment, and export workflow. No live mode until end-to-end validation.
