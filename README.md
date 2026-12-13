# Blindspot by Logiq

**See the payment failures Stripe can't.**

Live: https://blindspot-logiq.azurewebsites.net · Repo: https://github.com/pranshu2004/blindspot
Stripe x The Product Folks "Make it Count", Bengaluru, 13 Dec 2026. Track 1: Usage-Based.

## The problem
"Your Stripe success rate is 97%. Your sales are down 8%. Both are true, because the failing buyers never reached Stripe."

Stripe already fixes most bank-side declines (Authorization Boost: real-time retries, network tokens, card account updater) and alerts on authorization-rate drops. What no payment provider can see is a release that breaks checkout in the buyer's browser before any payment reaches it. Provider dashboards stay normal while sales fall, and teams find out days later from support tickets.

Our Incident A is modelled on a real public case: Apple Pay and Google Pay stopped working for coupon users with a Stripe Express Checkout IntegrationError (WooCommerce).

## Who pays and why
Online businesses abroad (US, UK, EU) that sell internationally with their own checkout and ship code often: D2C brands, SaaS, travel and ticketing. They pay because these losses are invisible in the dashboards they trust and hit revenue directly. Error trackers show generic browser errors; Blindspot is payment-specific, joins provider data with releases, proves whose fault it is, and acts safely. Built by Logiq, whose Hyperion engine does root-cause analysis for production incidents.

## How it works
1. Watches the checkout journey (started, reached Stripe, paid), browser errors, Stripe reason codes and which release each buyer saw (canary split).
2. Tests five causes: latest release, previous release, bank or card network, Stripe, change in buyer mix. Key test: if the old release fails as much as the new one, the release is not to blame.
3. AI reads the release diff with the evidence and names the exact file and line.
4. Acts only when all three hold: the cause is the merchant's code, confidence is at least 95%, at least 20 failures. Then it flips the feature flag back and lets lost buyers pay through Stripe Checkout for the exact cart. If the cause is outside the code, it changes nothing.

## Demo: 4 clicks
1. **Start plan:** pay $99 with 4242 4242 4242 4242. Header shows "Subscribed · metering on".
2. **Run Incident A:** "What Stripe sees" stays near 97.5% while "What you earn" drops to about 89%. 42 failures never reached Stripe, with $3,593 of revenue at risk. AI points to the exact line in `expressCheckout.js`. Three checks pass and checkout rolls back to v2.3.
3. **Continue with secure checkout:** pay with 4000 0027 6000 3184 and complete the 3D Secure test. "Sales protected" goes up via webhook.
4. **Run Incident B:** a bank-side spike at the same time as a harmless release. Release cleared, bank blamed, no rollback. It knows when not to act.

Use **Reset demo** between runs (keeps the subscription).

## Stripe products used
Checkout (subscription sign-up and rescue payment) · Billing meter on checkouts analysed · graduated tiered price with a $0 top tier as a cap · credit grant ($10 starter credits) · PaymentIntents (cancelled before rescue when one exists, so no double charge) · signature-verified webhooks (`checkout.session.completed`, `payment_intent.canceled`, `invoice.paid`).

## Pricing
$99/month base, plus 0.5 cents per checkout analysed up to 10k and 0.2 cents up to 100k, then $0 (capped bill). Not priced on "revenue protected".

## What's real vs simulated
Real Stripe sandbox calls: sign-up, rescue payment, meter events, credit grant, webhooks. Simulated: the checkout traffic in each incident (1,000 checkouts per run). Merchant and Logiq share one sandbox for the demo; in production we would use a small browser script plus a Stripe App or read-only restricted key. Root-cause logic is a compact version of Hyperion's method.

## Run it yourself
```bash
npm install
cp .env.example .env        # sandbox sk_test_ key
npm run setup-stripe        # creates product, meter, prices; paste the IDs into .env
npm start                   # http://localhost:3000
```
Deployed on Azure App Service (Node 20, one instance; demo state is in memory).

**Stripe fixes bank declines. We find the failures Stripe can't see, prove whose fault they are, and fix them when it's your code.**
