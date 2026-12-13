// Run once against your SANDBOX: npm run setup-stripe
// Creates the product, the Billing meter, the $99 base price and the graduated metered price.
require('dotenv').config();
const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

(async () => {
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_SECRET_KEY.startsWith('sk_test')) {
    throw new Error('Set STRIPE_SECRET_KEY to your sandbox (sk_test_) key first.');
  }
  const eventName = process.env.STRIPE_METER_EVENT_NAME || 'payments_analyzed';

  const product = await stripe.products.create({
    name: 'Blindspot',
    description: 'Root-cause analysis and safe auto-rollback for checkout incidents',
  });

  const meter = await stripe.billing.meters.create({
    display_name: 'Payments analysed',
    event_name: eventName,
    default_aggregation: { formula: 'sum' },
    customer_mapping: { event_payload_key: 'stripe_customer_id', type: 'by_id' },
    value_settings: { event_payload_key: 'value' },
  });

  const base = await stripe.prices.create({
    product: product.id,
    currency: 'usd',
    unit_amount: 9900,
    recurring: { interval: 'month' },
    nickname: 'Base fee',
  });

  // Graduated tiers: 0.5 cents per payment up to 10k, 0.2 cents up to 100k, then $0 (this caps the bill).
  const metered = await stripe.prices.create({
    product: product.id,
    currency: 'usd',
    billing_scheme: 'tiered',
    tiers_mode: 'graduated',
    recurring: { interval: 'month', usage_type: 'metered', meter: meter.id },
    tiers: [
      { up_to: 10000, unit_amount_decimal: '0.5' },
      { up_to: 100000, unit_amount_decimal: '0.2' },
      { up_to: 'inf', unit_amount: 0 },
    ],
    nickname: 'Payments analysed',
  });

  console.log('\nAdd these to your .env / hosting env vars:\n');
  console.log(`STRIPE_PRICE_BASE=${base.id}`);
  console.log(`STRIPE_PRICE_METERED=${metered.id}`);
  console.log(`STRIPE_METER_EVENT_NAME=${eventName}`);
  console.log(`\n(meter ${meter.id}, product ${product.id})`);
})().catch((e) => { console.error(e.message); process.exit(1); });
