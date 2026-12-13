# Supratim: Stripe, write-up, video, submission

Pranshu owns the code. Don't push to the repo; send him files instead. Code freeze at **1:25 PM**. Submission by **1:50 PM**.

## 1. Now
- [ ] DM Pranshu the sandbox secret key (`sk_test_...`). Never in a group chat or the repo.
- [ ] README is done (it's in the repo). Only the three links at the top get filled in at the end.

## 2. Webhook (as soon as Pranshu sends the live URL, about 1:15)
1. Stripe dashboard, make sure you're in **Sandbox**.
2. Developers → Webhooks → Add endpoint.
3. URL: `https://blindspot-logiq.azurewebsites.net/webhook` (use the exact URL Pranshu sends).
4. Events: `checkout.session.completed`, `payment_intent.canceled`, `invoice.paid`.
5. Copy the signing secret (`whsec_...`) and DM it to Pranshu.

## 3. Check the Stripe dashboard (1:15 to 1:25)
- [ ] A customer with an active subscription ($99 base + metered price)
- [ ] The rescue payment from Stripe Checkout
- [ ] Meter events under Billing → Meters
- [ ] The $10 credit grant (fine if skipped)

## 4. Video (1:25 to 1:38), 2 minutes
1. **Pain (15s):** "Your Stripe success rate is 97%. Your sales are down 8%. Both are true, because the failing buyers never reached Stripe."
2. **Sign-up (15s):** pay $99 with a test card, metering switches on.
3. **Incident A (40s):** What Stripe sees (97.5%) vs what you earn (89%), $3,593 at risk, the five cause cards, AI finds `expressCheckout.js:28`, three checks, rollback, rescue payment with 3D Secure.
4. **Incident B (30s):** a simple rule would roll back the new release. Blindspot says "not your code". We work alongside Stripe.
5. **Close (20s):** our own bill (meter + tiers), then: "Stripe fixes bank declines. We find the failures Stripe can't see, prove whose fault they are, and fix them when it's your code."

Click **Reset demo** before recording.

## 5. Submit (1:38 to 1:50)
- [ ] Live URL
- [ ] Public repo URL
- [ ] README (one-page write-up): fill in LIVE_URL, REPO_URL, VIDEO_URL and send the edited file to Pranshu to commit, or ask him to edit it
- [ ] Video link
- [ ] Submitted through the QR form **by 1:50**

## If a judge asks
- **Doesn't Stripe already do this?** Stripe fixes and detects bank-side declines. It can't see failures in your browser before the payment reaches it. Incident B shows we work alongside Stripe.
- **What's real?** Sign-up, rescue payment, meter events, credit grant and webhooks are real Stripe sandbox calls. The checkout traffic in each incident is simulated.
- **How do you see a merchant's data?** A small browser script on their checkout plus a Stripe App or read-only key. In the demo, merchant and Logiq share one sandbox.
- **Isn't auto-rollback risky?** It only flips a feature flag when all three checks pass: it's the merchant's code, confidence is at least 95%, and there are at least 20 failures.
- **Is this the full Hyperion engine?** A compact version of Hyperion's method. Say it plainly.
