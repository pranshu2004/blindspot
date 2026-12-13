// Blindspot by Logiq: see the payment failures Stripe can't
// One Express server: Stripe sign-up + webhooks + metering, incident simulator,
// 5-cause root-cause analysis, AI diff analysis, safe rollback and rescue checkout.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const Stripe = require('stripe');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_missing');
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const METER_EVENT = process.env.STRIPE_METER_EVENT_NAME || 'payments_analyzed';
const DIFF_V24 = fs.readFileSync(path.join(__dirname, 'diffs', 'v2.4.diff'), 'utf8');

// ---------------- In-memory state (single process; fine for a demo) ----------------
const state = {
  merchant: { customerId: null, subscriptionId: null, active: false, creditGranted: false },
  flags: { liveVersion: 'v2.3', canaryVersion: null, canaryShare: 0.5 },
  paymentsAnalysed: 0,
  salesProtectedCents: 0,
  stuck: [],           // stuck PaymentIntents awaiting rescue
  timeline: [],        // human-readable event log (newest first)
  lastIncident: null,
};
function log(msg) {
  state.timeline.unshift({ t: new Date().toISOString(), msg });
  state.timeline = state.timeline.slice(0, 60);
}

const app = express();

// ---------------- Webhook (raw body + signature verification) ----------------
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }
  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object;
        if (s.mode === 'subscription') {
          await activateMerchant(s.customer, s.subscription, 'webhook');
        } else if (s.mode === 'payment' && s.metadata && s.metadata.rescue_for) {
          markRescued(s.metadata.rescue_for, s.amount_total, 'webhook');
        }
        break;
      }
      case 'payment_intent.canceled':
        log(`Webhook: stuck payment ${event.data.object.id} cancelled (no double charge possible)`);
        break;
      case 'invoice.paid':
        log(`Webhook: invoice ${event.data.object.id} paid ($${(event.data.object.amount_paid / 100).toFixed(2)})`);
        break;
      default:
        break;
    }
  } catch (e) {
    console.error('Webhook handler error:', e.message);
  }
  res.json({ received: true });
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

async function activateMerchant(customerId, subscriptionId, source) {
  if (state.merchant.active && state.merchant.customerId === customerId) return;
  state.merchant = { ...state.merchant, customerId, subscriptionId, active: true };
  log(`Merchant subscribed via Stripe Checkout (${source}). Customer ${customerId}`);
  if (!state.merchant.creditGranted) {
    state.merchant.creditGranted = true; // claim first so webhook + return page can't both grant
    try {
      await stripe.billing.creditGrants.create({
        customer: customerId,
        name: 'Starter credits',
        category: 'promotional',
        amount: { type: 'monetary', monetary: { currency: 'usd', value: 1000 } },
        applicability_config: { scope: { price_type: 'metered' } },
      });
      log('Credit grant: $10 starter credits applied to metered usage');
    } catch (e) {
      state.merchant.creditGranted = false;
      log(`Credit grant skipped: ${e.message}`);
    }
  }
}

function markRescued(piId, amountCents, source) {
  const item = state.stuck.find((x) => x.id === piId);
  if (item && item.status !== 'rescued') {
    item.status = 'rescued';
    state.salesProtectedCents += amountCents || item.amount;
    log(`Rescue payment completed (${source}) for order ${item.order}: +$${((amountCents || item.amount) / 100).toFixed(2)} sales protected`);
  }
}

// ---------------- Sign-up: Checkout in subscription mode ----------------
app.post('/api/signup', async (req, res) => {
  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [
        { price: process.env.STRIPE_PRICE_BASE, quantity: 1 },
        { price: process.env.STRIPE_PRICE_METERED }, // metered: no quantity
      ],
      customer_email: (req.body && req.body.email) || undefined,
      success_url: `${APP_URL}/?signup_session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/?signup=cancelled`,
    });
    res.json({ url: session.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Fallback if the webhook is slow: confirm the session on return.
app.get('/api/confirm-signup', async (req, res) => {
  try {
    const s = await stripe.checkout.sessions.retrieve(req.query.session_id);
    if (s.status === 'complete') await activateMerchant(s.customer, s.subscription, 'return page');
    res.json({ ok: true, active: state.merchant.active });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/confirm-rescue', async (req, res) => {
  try {
    const s = await stripe.checkout.sessions.retrieve(req.query.session_id);
    if (s.payment_status === 'paid' && s.metadata && s.metadata.rescue_for) {
      markRescued(s.metadata.rescue_for, s.amount_total, 'return page');
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------------- Traffic simulator ----------------
// Deterministic pseudo-random so every run of an incident looks the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function simulate(kind) {
  const r = rng(kind === 'A' ? 42 : 17);
  const N_BEFORE = 400, N_AFTER = 600;
  const newVersion = kind === 'A' ? 'v2.4' : 'v2.5';
  const oldVersion = 'v2.3';
  const events = [];
  for (let i = 0; i < N_BEFORE + N_AFTER; i++) {
    const after = i >= N_BEFORE;
    const version = after && r() < 0.5 ? newVersion : oldVersion;
    const brand = r() < 0.6 ? 'visa' : 'mastercard';
    const coupon = r() < 0.3;          // buyer applied a discount code
    const express = r() < 0.45;        // buyer used Apple Pay / Google Pay (Express Checkout)
    let reachedStripe = true;
    let outcome = 'succeeded';
    let reason = null;
    // Normal background noise: ~3% bank declines, ~2% buyers abandon at the wallet sheet
    if (r() < 0.03) { outcome = 'failed'; reason = 'card_declined'; }
    else if (r() < 0.02) { outcome = 'failed'; reason = 'buyer_abandoned'; reachedStripe = false; }

    if (after && kind === 'A' && version === 'v2.4' && coupon && express) {
      // Bug: v2.4 sends pre-discount line items, so Stripe.js throws an IntegrationError
      // in the browser. The wallet sheet never opens. No API call ever reaches Stripe.
      outcome = 'failed'; reason = 'client_integration_error'; reachedStripe = false;
    }
    if (after && kind === 'B') {
      // External: issuer/network decline spike on one brand, on BOTH versions
      if (brand === 'visa' && r() < 0.35) { outcome = 'failed'; reason = 'card_declined'; reachedStripe = true; }
    }
    events.push({ i, after, version, brand, coupon, express, reachedStripe, outcome, reason, amount: 4900 + Math.floor(r() * 8000) });
  }
  return { events, newVersion, oldVersion, deployAt: N_BEFORE };
}

// ---------------- Root-cause analysis over 5 causes ----------------
const rate = (arr) => (arr.length ? arr.filter((e) => e.outcome === 'failed').length / arr.length : 0);
function zTwoProp(a, b) {
  const n1 = a.length, n2 = b.length;
  if (!n1 || !n2) return 0;
  const p1 = rate(a), p2 = rate(b), p = (p1 * n1 + p2 * n2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)) || 1e-9;
  return (p1 - p2) / se;
}
// Confidence from |z| via normal CDF approximation
function conf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return Math.min(0.999, erf);
}
const pct = (x) => `${(x * 100).toFixed(1)}%`;

function analyse(sim) {
  const { events, newVersion, oldVersion } = sim;
  const before = events.filter((e) => !e.after);
  const after = events.filter((e) => e.after);
  const aNew = after.filter((e) => e.version === newVersion);
  const aOld = after.filter((e) => e.version === oldVersion);
  const failuresAfter = after.filter((e) => e.outcome === 'failed').length;

  const causes = [];

  // 1. Latest release: counterfactual = old version, same time window
  const zNew = zTwoProp(aNew, aOld);
  const latestAccepted = rate(aNew) - rate(aOld) > 0.08 && zNew > 3;
  const ce = (arr) => arr.filter((e) => e.reason === 'client_integration_error');
  causes.push({
    id: 'latest_release',
    name: `Latest release (${newVersion})`,
    verdict: latestAccepted ? 'accepted' : 'rejected',
    confidence: latestAccepted ? conf(zNew) : 1 - conf(zNew) * 0.5,
    evidence: `Failure rate on ${newVersion}: ${pct(rate(aNew))} vs ${oldVersion} in the same window: ${pct(rate(aOld))}. ` +
      (latestAccepted
        ? `${ce(aNew).length} buyers on ${newVersion} hit a browser IntegrationError (coupon + Apple/Google Pay) vs ${ce(aOld).length} on ${oldVersion}. These never reached Stripe.`
        : `No significant difference between versions, so the release did not cause this.`),
  });

  // 2. Previous release: is the old version itself degrading vs its own baseline?
  const zOld = zTwoProp(aOld, before);
  const prevAccepted = !latestAccepted && rate(aOld) - rate(before) > 0.08 && zOld > 3 && Math.abs(zNew) < 2;
  causes.push({
    id: 'previous_release',
    name: `Previous release (${oldVersion})`,
    verdict: 'rejected',
    confidence: 0.9,
    evidence: `${oldVersion} has been live since before the incident with a ${pct(rate(before))} baseline failure rate; ` +
      (prevAccepted ? 'it degraded, but on every version at once, which points outside the code.' : 'no change in its own code path.'),
  });

  // 3. Bank / card network: failures concentrated on one brand, equally across versions
  const brands = ['visa', 'mastercard'];
  let worst = null;
  for (const b of brands) {
    const aB = after.filter((e) => e.brand === b), bB = before.filter((e) => e.brand === b);
    const declAfter = aB.filter((e) => e.reason === 'card_declined').length / (aB.length || 1);
    const declBefore = bB.filter((e) => e.reason === 'card_declined').length / (bB.length || 1);
    const vNew = aB.filter((e) => e.version === newVersion), vOld = aB.filter((e) => e.version === oldVersion);
    const d = { b, declAfter, declBefore, jump: declAfter - declBefore,
      newDecl: vNew.filter((e) => e.reason === 'card_declined').length / (vNew.length || 1),
      oldDecl: vOld.filter((e) => e.reason === 'card_declined').length / (vOld.length || 1) };
    if (!worst || d.jump > worst.jump) worst = d;
  }
  const netAccepted = worst.jump > 0.12 && Math.abs(worst.newDecl - worst.oldDecl) < 0.08;
  causes.push({
    id: 'network',
    name: 'Bank or card network',
    verdict: netAccepted ? 'accepted' : 'rejected',
    confidence: netAccepted ? 0.97 : 0.9,
    evidence: netAccepted
      ? `Bank declines on ${worst.b} jumped from ${pct(worst.declBefore)} to ${pct(worst.declAfter)}, equally on ${newVersion} (${pct(worst.newDecl)}) and ${oldVersion} (${pct(worst.oldDecl)}). Other brands are normal.`
      : `Bank decline rates are flat (largest change: ${worst.b} ${pct(worst.declBefore)} → ${pct(worst.declAfter)}).`,
  });

  // 4. Stripe itself
  causes.push({
    id: 'stripe',
    name: 'Stripe (API errors)',
    verdict: 'rejected',
    confidence: 0.95,
    evidence: `0 api_error / 5xx responses from Stripe. Success rate of payments that reached Stripe: ${pct(1 - rate(after.filter((e) => e.reachedStripe)))}.`,
  });

  // 5. Traffic mix change
  const share = (arr, f) => arr.filter(f).length / (arr.length || 1);
  const cxB = share(before, (e) => e.coupon && e.express), cxA = share(after, (e) => e.coupon && e.express);
  causes.push({
    id: 'traffic_mix',
    name: 'Change in which buyers are arriving',
    verdict: Math.abs(cxA - cxB) > 0.1 ? 'accepted' : 'rejected',
    confidence: 0.9,
    evidence: `Share of buyers using a coupon with Apple/Google Pay: ${pct(cxB)} before vs ${pct(cxA)} after. Brand mix unchanged.`,
  });

  const top = causes.find((c) => c.verdict === 'accepted') || null;
  const MIN_FAILURES = 20, MIN_CONF = 0.95;
  const conditions = [
    { name: "Cause is the merchant's own code", ok: !!top && top.id === 'latest_release' },
    { name: `Confidence ≥ ${MIN_CONF * 100}%`, ok: !!top && top.confidence >= MIN_CONF },
    { name: `At least ${MIN_FAILURES} failures observed`, ok: failuresAfter >= MIN_FAILURES },
  ];
  const safeToAct = conditions.every((c) => c.ok);

  // Time series (buckets of 50) for the chart
  const series = [];
  for (let i = 0; i < events.length; i += 50) {
    const chunk = events.slice(i, i + 50);
    series.push({
      bucket: i / 50,
      afterDeploy: chunk[0].after,
      newRate: rate(chunk.filter((e) => e.version === newVersion)),
      oldRate: rate(chunk.filter((e) => e.version === oldVersion)),
    });
  }

  return {
    newVersion, oldVersion,
    totals: {
      analysed: events.length, failuresAfter, failRateNew: rate(aNew), failRateOld: rate(aOld), baseline: rate(before),
      // What Stripe can see: only payments that reached Stripe
      stripeSuccessBefore: 1 - rate(before.filter((e) => e.reachedStripe)),
      stripeSuccessAfter: 1 - rate(after.filter((e) => e.reachedStripe)),
      // What the merchant actually earns: completed checkouts / started checkouts
      completionBefore: 1 - rate(before),
      completionAfter: 1 - rate(after),
      neverReachedStripe: after.filter((e) => e.reason === 'client_integration_error').length,
      // Revenue from checkouts that failed before reaching Stripe (lost to the merchant's own code)
      revenueAtRiskCents: after.filter((e) => e.reason === 'client_integration_error').reduce((s, e) => s + e.amount, 0),
    },
    causes, top, conditions, safeToAct, series,
    naiveRule: `A "blame the latest release" rule would roll back ${newVersion}.`,
  };
}

// ---------------- AI diff analysis ----------------
const CACHED_AI = {
  file: 'web/checkout/expressCheckout.js',
  line: 28,
  removed: 'lineItems: totals.lines.map((l) => ({ name: l.name, amount: l.discountedAmount }))',
  explanation: 'The v2.4 refactor builds the Apple Pay / Google Pay line items from raw cart prices instead of the discounted totals. When a coupon is applied, the line items add up to more than the payable amount, so Stripe.js rejects them with an IntegrationError in the browser and the wallet sheet never opens. No request reaches Stripe, which is why Stripe-side success rates look normal.',
  fix: 'Build lineItems from totals.lines (discounted amounts) as in v2.3, or roll back to v2.3.',
};

async function aiDiffAnalysis(evidence) {
  const prompt = `You are a payments incident root-cause analyst. A checkout release caused payment failures that happen in the browser before any request reaches the payment provider.
Evidence (JSON): ${JSON.stringify(evidence)}
Code diff of the release:
${DIFF_V24}
Identify the exact change that caused the failures. Reply ONLY with JSON:
{"file": string, "line": number (line in the NEW or OLD file where the removed call was), "removed": string (the removed code), "explanation": string (2-3 sentences, plain English), "fix": string (1 sentence)}`;
  try {
    if (process.env.OPENAI_API_KEY) {
      let base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/';
      if (!base.endsWith('/')) base += '/';
      const r = await fetch(`${base}chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'api-key': process.env.OPENAI_API_KEY },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(j.error && j.error.message) || 'error'}`);
      return { ...JSON.parse(j.choices[0].message.content), source: 'live AI' };
    }
    if (process.env.ANTHROPIC_API_KEY) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5', max_tokens: 600, messages: [{ role: 'user', content: prompt }] }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(j.error && j.error.message) || 'error'}`);
      const text = j.content[0].text;
      return { ...JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)), source: 'live AI' };
    }
  } catch (e) {
    console.error('AI analysis failed, using cached:', e.message);
  }
  return { ...CACHED_AI, source: process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY ? 'cached analysis (AI call failed)' : 'cached analysis (no AI key set)' };
}

// ---------------- Incidents ----------------
async function reportUsage(n) {
  state.paymentsAnalysed += n;
  if (!state.merchant.customerId) return 'not subscribed yet (usage counted locally)';
  try {
    await stripe.billing.meterEvents.create({
      event_name: METER_EVENT,
      payload: { stripe_customer_id: state.merchant.customerId, value: String(n) },
    });
    return `meter event sent: ${n} payments analysed`;
  } catch (e) {
    return `meter event failed: ${e.message}`;
  }
}

async function createLostCheckout() {
  // A buyer who hit the v2.4 IntegrationError. No PaymentIntent was ever created,
  // so there is nothing to cancel and no double-charge risk. The rescue opens
  // Stripe Checkout for the exact discounted cart.
  const id = `lost_${Date.now().toString(36)}`;
  const item = { id, paymentIntentId: null, amount: 6320, status: 'lost (never reached Stripe)', order: 'A-1042',
    note: '$79.00 cart with 20% coupon' };
  state.stuck.unshift(item);
  log(`Order #A-1042 ($63.20 after coupon) failed in the browser on v2.4; Stripe never saw it`);
  return item;
}

app.post('/api/incident/:kind', async (req, res) => {
  const kind = req.params.kind === 'B' ? 'B' : 'A';
  try {
    // reset flags for a clean run
    state.flags = { liveVersion: 'v2.3', canaryVersion: kind === 'A' ? 'v2.4' : 'v2.5', canaryShare: 0.5 };
    log(`Deploy ${state.flags.canaryVersion} to 50% of buyers (canary)`);
    const sim = simulate(kind);
    const analysis = analyse(sim);
    let ai = null, stuck = null, action;

    if (analysis.safeToAct) {
      ai = await aiDiffAnalysis({ totals: analysis.totals, top: analysis.top });
      state.flags.canaryVersion = null; // feature-flag flip: everyone back on v2.3
      action = { type: 'rollback', text: `All 3 conditions met. Feature flag flipped: 100% of buyers back on ${analysis.oldVersion}.` };
      log(action.text);
      stuck = await createLostCheckout();
    } else {
      action = { type: 'none', text: 'Not your code. No rollback. Monitoring the bank/network issue.' };
      log(`${analysis.naiveRule} Blindspot did not: cause is outside the code.`);
    }
    const usage = await reportUsage(sim.events.length);
    log(`Billing: ${usage}`);
    state.lastIncident = { kind, analysis, ai, action, stuck, at: new Date().toISOString() };
    res.json(state.lastIncident);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------------- Rescue: cancel stuck PI first, then Checkout for the exact amount ----------------
app.post('/api/rescue/:id', async (req, res) => {
  const item = state.stuck.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Unknown order' });
  try {
    if (item.paymentIntentId) {
      const pi = await stripe.paymentIntents.retrieve(item.paymentIntentId);
      if (pi.status === 'succeeded') return res.status(409).json({ error: 'Already paid' });
      if (pi.status !== 'canceled') {
        await stripe.paymentIntents.cancel(pi.id);
        log(`Cancelled open payment ${pi.id} before rescue (prevents double charge)`);
      }
    }
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price_data: { currency: 'usd', unit_amount: item.amount, product_data: { name: `Acme order #${item.order} (coupon applied)` } }, quantity: 1 }],
      metadata: { rescue_for: item.id },
      success_url: `${APP_URL}/?rescue_session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/?rescue=cancelled`,
    }, { idempotencyKey: `rescue-${item.id}` });
    item.status = 'rescue checkout open';
    log(`Rescue Stripe Checkout opened for order #${item.order} ($${(item.amount / 100).toFixed(2)})`);
    res.json({ url: session.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/state', (req, res) => res.json({
  merchant: state.merchant, flags: state.flags, paymentsAnalysed: state.paymentsAnalysed,
  salesProtectedCents: state.salesProtectedCents, stuck: state.stuck, timeline: state.timeline,
  lastIncident: state.lastIncident,
}));

// Reset demo: clears incidents, lost buyers and counters. Keeps the subscription so
// a judge doesn't have to sign up again; pass {full:true} to clear that too.
app.post('/api/reset', (req, res) => {
  const keepMerchant = !(req.body && req.body.full);
  Object.assign(state, {
    merchant: keepMerchant ? state.merchant : { customerId: null, subscriptionId: null, active: false, creditGranted: false },
    flags: { liveVersion: 'v2.3', canaryVersion: null, canaryShare: 0.5 },
    salesProtectedCents: 0, stuck: [], timeline: [], lastIncident: null,
  });
  log(keepMerchant ? 'Demo reset (subscription kept)' : 'Demo fully reset');
  res.json({ ok: true });
});

app.get('/healthz', (req, res) => res.send('ok'));

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Blindspot on ${APP_URL} (port ${PORT})`));
}
module.exports = { simulate, analyse };
