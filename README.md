# LastHop

[Try LastHop on Render](https://lasthop.onrender.com) · [Watch the two-minute walkthrough](docs/LastHop-walkthrough.mp4)

**Stolen money moves through mule accounts in minutes. LastHop works out which few accounts to hold before it is cashed out.**

![LastHop recommending five accounts to lock](docs/screenshot.png)

## The problem

When someone is tricked into sending money, it is split across several "mule" accounts and withdrawn as cash or crypto. The usual responses both fail:

- **Freeze the first account.** By the time the theft is reported, the money has moved on.
- **Freeze every account it touched.** This also hits shopkeepers and ordinary people who were unknowingly paid with stolen money.

## What LastHop does

1. **Traces** the stolen share of every balance, payment by payment.
2. **Scores** each account it reached, and those it is likely to reach next, for how likely it is to be a mule.
3. **Plans** the holds that save the most money, weighed against expected harm to innocent people.
4. **Holds only the stolen money.** The account holder keeps using the rest.
5. **Records** each approval in a tamper-evident log and drafts a request to each bank.

A person approves every hold. The 3D view shows the case as plumbing. Each glass is a bank account, sized by how much stolen money passes through. Orange money is still moving, green is locked and safe, red is lost. A three-step guide (Watch, Lock, Result) walks a first-time user through it in plain language.

## Results

226 simulated thefts from worlds the model never saw, reported after 60 minutes:

| Policy | Stolen money recovered | Innocent accounts hit per case |
|---|---|---|
| Freeze first account only | 19.5% | 0.00 |
| Freeze everyone touched | 77.1% | 1.34 |
| **LastHop** | **74.4%** | **0.33** |

The classifier catches 75% of payments into mule accounts when 1 in 1,000 ordinary payments is flagged by mistake (average precision 0.92). The app's **Does it work?** page has every reporting delay.

**These numbers come from synthetic data.** Real mule data is not public, so LastHop uses its own payments simulator. It includes innocent accounts that look guilty, such as payment agents who forward money within minutes. A real deployment would need retraining and testing on bank data. The six demo cases were chosen because they show a visible decision; the table uses every case.

## Run it

Needs Python 3.11+ and Node 22+. On Windows, double-click `start.bat` and open http://localhost:8000.

On macOS or Linux:

```sh
(cd frontend && npm ci && npm run build)
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn lasthop.api:app --port 8000
```

- Tests: `cd backend && python -m pytest`
- Retrain and rerun the backtest (about 7 minutes): `python -m lasthop.train`
- API reference: http://localhost:8000/docs

To try your own data, choose **Use my data** and pick a CSV with `id, time, from, to, amount`. Name cash and crypto destinations starting with `ATM` or `EXCH`. `samples/transactions.csv` works with the payment ID in `samples/reported.txt`.

## Put it online

The `Dockerfile` serves the interface and the API from one container, and `render.yaml` describes it for [Render](https://render.com). Push the repository to GitHub, then in Render choose **New > Blueprint** and pick it.

The container sets `LASTHOP_PUBLIC=1`. Each visitor then sees only their own uploads and history, and uploads are limited to 5 MB. Uploads are kept in memory and history in a temporary file, so both are lost on a restart. Visitors are not signed in: do not upload real customer data.

`public-demo/` is a separate static version with saved answers and no server. Uploads and changing the recommended holds are turned off there.

## How it works

| File | Role |
|---|---|
| `backend/lasthop/world.py` | Payments simulator |
| `backend/lasthop/features.py` | 16 behaviour signals, using only the past |
| `backend/lasthop/engine.py` | Replays payments with holds applied and tracks stolen money pro rata |
| `backend/lasthop/model.py` | Gradient-boosted classifier, calibration, explanations |
| `backend/lasthop/planner.py` | Chooses holds: money saved, minus harm to innocents, minus effort |
| `backend/lasthop/train.py` | Training and the policy backtest |
| `backend/lasthop/audit.py` | Hash-chained decision log |
| `frontend/src/Rig.tsx` | 3D scene; every model is built in code |

## Before real use

- Sign-in and roles. Today the officer's name is typed in, not verified.
- Live bank feeds and hold requests. Requests are drafted, not sent.
- Legal agreement on tracing rules and cross-bank data sharing.
