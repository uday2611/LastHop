"""Train on some simulated worlds, test on entirely different ones.

    python -m lasthop.train
"""
from __future__ import annotations

import json
import time

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve

from .engine import WINDOW, Hold, balances_before, outcome, replay
from .features import NAMES, History
from .model import PATH, MuleModel, logit
from .planner import plan
from .world import DAY, is_exit, make_world

TRAIN, CALIB, TEST = range(1, 7), range(11, 14), range(101, 105)
DELAYS = [5, 10, 20, 30, 45, 60, 90]
BANK_LAG = 2.0  # minutes for a bank to act on a hold


def dataset(seeds):
    X, y, stolen = [], [], []
    for s in seeds:
        w = make_world(s)
        h = History(w.txns)
        illicit_in = set()
        for x in w.txns:
            if x.t < 5 * DAY or is_exit(x.dst):
                continue
            X.append(h.features(x.src, x.dst, x.amount, x.t))
            y.append(x.illicit and x.dst in w.mules)
            stolen.append(x.illicit)
    return np.array(X), np.array(y), np.array(stolen)


def rule_score(X):
    """What a hand-written bank rule looks like: new-ish, forwards most money, quickly."""
    i = {n: k for k, n in enumerate(NAMES)}
    return (X[:, i["out_in_7d"]] > 0.8) * 1.0 + (X[:, i["dwell_min"]] < 60) + (X[:, i["days_known"]] < 14) + (X[:, i["amount_vs_usual"]] > 1.5) + (X[:, i["new_sender"]] > 0)


def curve(y, s, points=60):
    p, r, _ = precision_recall_curve(y, s)
    grid = np.linspace(0.02, 1, points)
    return [{"recall": round(float(g), 3), "precision": round(float(p[r >= g].max()), 4)} for g in grid]


def backtest(m: MuleModel, seeds):
    sums = {(pol, d): [] for pol in ("none", "first", "blanket", "lasthop") for d in DELAYS}
    for s in seeds:
        w = make_world(s)
        h = History(w.txns)
        innocent = lambda a: a not in w.mules
        for th in w.thefts:
            start = balances_before(w.txns, w.opening, th.t)
            win = [x for x in w.txns if th.t <= x.t <= th.t + WINDOW]
            ids = {x.id for x in win if x.src == th.victim and x.illicit}
            end = th.t + WINDOW
            for d in DELAYS:
                t = th.t + d
                seen = replay(win, start, ids, [], t)
                # Same noise floor the planner uses, so the comparison is fair.
                floor = max(100.0, th.amount * 0.002)
                touched = [a for a, v in seen.taint.items() if v > floor and not is_exit(a) and a != th.victim]
                firsts = {x.dst for x in win if x.id in ids and x.t <= t}
                p = plan(h, m, seen.taint, t, th.amount, th.victim)
                at = t + BANK_LAG
                options = {
                    "none": [],
                    "first": [Hold(a, at, "freeze") for a in firsts],
                    "blanket": [Hold(a, at, "freeze") for a in touched],
                    "lasthop": [Hold(x["account"], at) for x in p["holds"]],
                }
                for name, holds in options.items():
                    o = outcome(replay(win, start, ids, holds, end), th.amount, innocent)
                    o["holds"] = len(holds)
                    sums[(name, d)].append(o)
    out = []
    for (name, d), rows in sums.items():
        n = len(rows)
        share = [r["recovered"] / r["loss"] for r in rows]
        out.append({
            "policy": name, "delay": d, "cases": n,
            "recovered": float(np.mean(share)),
            "recovered_se": float(np.std(share) / n ** 0.5),
            "innocent_accounts": sum(r["innocent_accounts"] for r in rows) / n,
            "innocent_locked": sum(r["innocent_locked"] for r in rows) / n,
            "holds": sum(r["holds"] for r in rows) / n,
        })
    return out


def main():
    t0 = time.time()
    X, y, _ = dataset(TRAIN)
    print(f"train rows {len(y):,}  mule receipts {int(y.sum()):,}")
    clf = HistGradientBoostingClassifier(max_iter=250, learning_rate=0.06, max_leaf_nodes=24, min_samples_leaf=40, l2_regularization=2.0, random_state=7)
    clf.fit(X, y)
    Xc, yc, sc = dataset(CALIB)
    cal = LogisticRegression().fit(logit(clf.predict_proba(Xc[sc])[:, 1]).reshape(-1, 1), yc[sc])
    m = MuleModel(clf, cal, np.median(X[~y], axis=0))
    m.save()
    Xt, yt, _ = dataset(TEST)
    s, rule = m.raw(Xt), rule_score(Xt)
    neg = np.sort(s[~yt])
    thr = neg[int(len(neg) * 0.999)]
    report = {
        "test_rows": int(len(yt)), "test_mule_receipts": int(yt.sum()), "train_rows": int(len(y)),
        "pr_auc": float(average_precision_score(yt, s)), "pr_auc_rule": float(average_precision_score(yt, rule)),
        "recall_at_1_in_1000": float((s[yt] > thr).mean()),
        "pr_curve": curve(yt, s), "pr_curve_rule": curve(yt, rule),
    }
    print({k: v for k, v in report.items() if "curve" not in k})
    report["backtest"] = backtest(m, TEST)
    for r in report["backtest"]:
        print(f"{r['policy']:8} {r['delay']:3}  recovered {r['recovered']:.1%} +/-{r['recovered_se']:.1%}  innocents {r['innocent_accounts']:.2f}  locked {r['innocent_locked']:,.0f}  holds {r['holds']:.1f}  n={r['cases']}")
    (PATH.parent / "metrics.json").write_text(json.dumps(report, indent=1))
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
