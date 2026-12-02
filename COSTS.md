# Costs

All third-party prices below are **approximate public list prices as understood in December 2026 and must
be confirmed on the vendors' pricing pages before budgeting.** Nothing here is a quote.

## Spent so far

| Item | Amount |
|---|---|
| fal.ai creative generation | **$0.00** of the $0.50 budget (0 generations, 0 failed attempts) |
| Cloudflare | $0 (one empty D1 database and two empty queues created) |
| Twilio | $0 (never called) |

### Why the fal.ai budget was not used

The brief made it optional and asked that credits not be spent on anything code does better. The assets
the product needed were a logo, a loader, a success animation, a dispatch demonstration and a social image.
A minimalist mark that must work at 16px is a vector-drawing problem; the animations are short state
transitions that need to be themable, accessible and reduced-motion aware; and the hero needs to show the
*actual* interface. Generated raster or video would have been heavier, harder to keep on-brand and a
maintenance liability, and $0.50 buys only a handful of attempts. The remaining $0.50 is untouched. A
reasonable future use is one illustrated hero or onboarding image, generated once and committed to the
repository — never called at runtime.

## Infrastructure (Cloudflare)

| Service | Free allowance (approx.) | Paid |
|---|---|---|
| Workers | 100k requests/day | Workers Paid ≈ $5/month, includes ~10M requests |
| D1 | 5 GB, millions of row reads/day | Included in Workers Paid up to generous limits, then per-row |
| Queues | Included allowance | ≈ $0.40 per million operations |
| R2 | 10 GB, no egress fees | ≈ $0.015/GB-month |
| Cron Triggers, Turnstile, static assets | Free | — |

Expectation: **$0–5/month** until well past the first paying customers. The one-minute cron is 43,200
invocations a month, each a handful of indexed queries. Realistically budget the $5 Workers Paid plan for
production (higher CPU limits — scrypt password hashing is the only CPU-heavy operation — longer D1 Time
Travel, and no daily request ceiling).

## Messaging (Twilio) — the real variable cost

| Item | Approx. |
|---|---|
| Outbound SMS, US | ≈ $0.008 per segment + carrier fee ≈ $0.003–0.005 per segment |
| Inbound SMS | ≈ $0.008 |
| Local number | ≈ $1.15/month |
| A2P 10DLC brand registration | one-time, roughly $4–$45 depending on tier |
| A2P 10DLC campaign | ≈ $15 vetting + ≈ $1.50–$10/month |

The app estimates with `SMS_EST_COST_MICROS_PER_SEGMENT` (default 11000 = $0.011) and labels it an
estimate everywhere. Actual prices are back-filled from Twilio per message and shown separately.

**The default job text is two segments** (about 210 characters with the personal link). A typical dispatch:

| Scenario | Messages | Est. cost |
|---|---|---|
| Job to 10 contractors + 1 confirmation | 10 × 2 seg + 1 × 1 seg | ≈ $0.23 |
| + two reminders to the assignee | + 2 × 1 seg | ≈ $0.25 |
| 100 such jobs a month | | ≈ $25 |

Ways to lower it: shorten the template to one segment (drop the location or pay line), send to fewer,
better-matched contractors (categories, service area, priority distribution), keep "re-text contractors who
haven't responded" off (the default).

A dedicated sender per organization (ISV model) multiplies the registration and number fees by the number
of organizations using it — a reason to make it a paid-plan feature.

## Other

| Item | Cost |
|---|---|
| Domain `taskbuzz.app` | ≈ $15–20/year |
| Transactional email (Cloudflare Email Service) | Low/usage-based — confirm when enabling |
| Stripe (when billing exists) | ≈ 2.9% + $0.30 per charge |
| GitHub Actions | Within free minutes at this size |
| Railway | Not used |

No other paid service is required.
