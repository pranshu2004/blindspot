# Pranshu: code, deploy, test

You own the repo. Nobody else pushes code. Code freeze at **1:25 PM**. Submission by **1:50 PM**.

## 1. Repo (by 1:05)
```bash
unzip blindspot.zip && cd blindspot
git init && git add . && git commit -m "Blindspot by Logiq"
gh repo create blindspot --public --source=. --push
```
Send the repo URL to Supratim.

## 2. Stripe setup (by 1:08)
- Get the sandbox `sk_test_` key from Supratim (DM only).
- `npm install`, `cp .env.example .env`, paste the key.
- `npm run setup-stripe`, paste the 3 printed lines into `.env`.
- Add `OPENAI_API_KEY` (a separate key for the hackathon, so it can be revoked tonight).
- Optional local check: `npm start`, open http://localhost:3000, click Incident A and B.

## 3. Deploy to Azure (by 1:15)
```bash
az login
az webapp up --name blindspot-logiq --runtime "NODE:20-lts" --sku B1 --location centralindia
az webapp config set -n blindspot-logiq -g <rg> --always-on true
az webapp config appsettings set -n blindspot-logiq -g <rg> --settings \
  STRIPE_SECRET_KEY=sk_test_... STRIPE_PRICE_BASE=... STRIPE_PRICE_METERED=... \
  STRIPE_METER_EVENT_NAME=payments_analyzed \
  APP_URL=https://blindspot-logiq.azurewebsites.net OPENAI_API_KEY=sk-...
```
- Send the live URL to Supratim.
- When he sends `whsec_...`: `az webapp config appsettings set -n blindspot-logiq -g <rg> --settings STRIPE_WEBHOOK_SECRET=whsec_...`
- Logs: `az webapp log tail -n blindspot-logiq -g <rg>`

## 4. Test on the live URL (1:15 to 1:25)
- [ ] Start plan, pay with 4242 4242 4242 4242, header shows "Subscribed · metering on"
- [ ] Run Incident A: 97.5% vs 89%, 42 failures, $3,593 at risk, AI says `expressCheckout.js:28` with source "live AI", 3 checks pass, rollback
- [ ] Continue with secure checkout, pay with 4000 0027 6000 3184, finish 3D Secure, "Sales protected" goes up
- [ ] Run Incident B: release rejected, bank accepted, no rollback
- [ ] Reset demo works
- [ ] Timeline shows the webhook lines (if not, the webhook secret is wrong)

## If something fails
| Problem | Fix |
|---|---|
| App doesn't start | `az webapp log tail`; check app settings are set |
| Webhook 400 | `STRIPE_WEBHOOK_SECRET` doesn't match; copy again |
| setup-stripe fails on meter or price | `npm i stripe@latest`, run again |
| AI shows "cached analysis (AI call failed)" | Check the key; fine to leave after 1:25 |
| Credit grant "skipped" in timeline | Optional feature; ignore |
| Sign-up doesn't show Subscribed | Check `APP_URL` is the exact deployed URL, no trailing slash |

## After 1:25
No code changes unless something is broken. Do the clicks for the video. Open the live URL a minute before judging.
