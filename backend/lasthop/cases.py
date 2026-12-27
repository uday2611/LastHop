"""A case: one reported theft and everything needed to trace, plan and replay it."""
from __future__ import annotations

import csv
import io
from collections import defaultdict
from datetime import datetime

from .engine import WINDOW, Hold, balances_before, outcome, replay
from .features import History
from .model import MuleModel
from .planner import plan
from .world import Txn, World, bank_of, is_exit

BANK_LAG = 2.0


def merge(a: str) -> str:
    return "ATM" if a.startswith("ATM") else "EXCH" if a.startswith("EXCH") else a


class Case:
    def __init__(self, cid, title, txns, opening, victim, stolen_ids, t0, history=None, mules=None):
        self.id, self.title, self.txns, self.victim, self.t0 = cid, title, txns, victim, t0
        self.stolen_ids, self.mules = stolen_ids, mules
        self.loss = sum(x.amount for x in txns if x.id in stolen_ids)
        self.history = history or History(txns)
        self.start = balances_before(txns, opening, t0)
        self.window = [x for x in txns if t0 <= x.t <= t0 + WINDOW]
        self.base = replay(self.window, self.start, stolen_ids, [], t0 + WINDOW)
        self._shape()
        self.report_at = self._report_minute()

    def _report_minute(self):
        """A plausible moment for the call: money has spread, most of it not yet cashed out."""
        best, run = 10, defaultdict(float)
        frames = iter(self.base.frames)
        f = next(frames, None)
        for t in range(5, 65, 5):
            while f and f["t"] <= self.t0 + t:
                run[f["src"]] -= f["stolen"]
                run[merge(f["dst"])] += f["stolen"]
                f = next(frames, None)
            if run["ATM"] + run["EXCH"] > 0.25 * self.loss:
                break
            best = max(best, t)
        return best

    def _shape(self):
        floor = self.loss * 0.005
        depth, peak, run = {self.victim: 0}, defaultdict(float), defaultdict(float)
        for f in self.base.frames:
            if f["stolen"] < floor or f["src"] not in depth:
                continue
            d = merge(f["dst"])
            depth.setdefault(d, depth[f["src"]] + 1)
            run[d] += f["stolen"]
            run[f["src"]] -= f["stolen"]
            peak[d] = max(peak[d], run[d])
        peak[self.victim] = self.loss
        inner = max([v for k, v in depth.items() if k not in ("ATM", "EXCH")])
        self.nodes = [
            {"id": a, "depth": inner + 1 if a in ("ATM", "EXCH") else d, "peak": peak[a],
             "kind": "victim" if a == self.victim else {"ATM": "atm", "EXCH": "exchange"}.get(a, "account"),
             "bank": "" if a in ("ATM", "EXCH") else bank_of(a)}
            for a, d in depth.items()
        ]
        self.shown = set(depth)

    def innocent(self, model: MuleModel):
        if self.mules is not None:
            return lambda a: a not in self.mules
        got = {}
        for x in self.window:
            if self.base.taint.get(x.dst, 0) > 1 and x.amount > got.get(x.dst, (0,))[0]:
                got[x.dst] = (x.amount, x)
        keys = list(got)
        p = dict(zip(keys, model.given_stolen(model.raw([self.history.features(got[k][1].src, k, got[k][0], got[k][1].t) for k in keys])))) if keys else {}
        return lambda a: p.get(a, 0) < 0.5

    def summary(self):
        end = max((f["t"] for f in self.base.frames if is_exit(f["dst"])), default=self.t0 + WINDOW)
        return {"id": self.id, "title": self.title, "loss": self.loss, "accounts": sum(n["kind"] == "account" for n in self.nodes),
                "victim": self.victim, "clock": self.t0 % 1440, "last_exit": end - self.t0, "simulated": self.mules is not None, "report_at": self.report_at}

    def detail(self):
        return {**self.summary(), "window": WINDOW, "bank_lag": BANK_LAG, "nodes": self.nodes}

    def _holds(self, holds):
        return [Hold(h["account"], self.t0 + h["t"]) for h in holds]

    def simulate(self, holds: list[dict], model: MuleModel):
        r = replay(self.window, self.start, self.stolen_ids, self._holds(holds), self.t0 + WINDOW)
        inn = self.innocent(model)
        frames = []
        for f in r.frames:
            s, d = merge(f["src"]), merge(f["dst"])
            # Accounts too small to draw become OTHER, so every balance on screen still adds up.
            s, d = (x if x in self.shown else "OTHER" for x in (s, d))
            if s != d:
                frames.append({**f, "src": s, "dst": d, "t": f["t"] - self.t0})
        return {"frames": frames, "outcome": outcome(r, self.loss, inn), "without": outcome(self.base, self.loss, inn),
                "innocent": [n["id"] for n in self.nodes if n["kind"] == "account" and inn(n["id"])]}

    def plan(self, t: float, holds: list[dict], model: MuleModel, care: float, budget: int):
        now = self.t0 + t
        r = replay(self.window, self.start, self.stolen_ids, self._holds(holds), now)
        h = self.history
        if holds:  # payments our own holds stopped must not appear in the evidence
            h = History([x for x in self.txns if x.t < self.t0] + r.executed)
        out = plan(h, model, r.taint, now, self.loss, self.victim, care, budget, {x["account"] for x in holds})
        for x in out["holds"] + out["spared"]:
            x["bank"] = bank_of(x["account"])
        return out


def demo_cases(w: World, want: int = 6) -> list[Case]:
    h, picked, rings = History(w.txns), [], set()
    for th in w.thefts[::-1]:
        if th.ring in rings or len(picked) == want:
            continue
        ids = {x.id for x in w.txns if x.t >= th.t and x.t <= th.t + 60 and x.src == th.victim and x.illicit}
        c = Case("", "", w.txns, w.opening, th.victim, ids, th.t, h, w.mules)
        size, last = len(c.nodes), c.summary()["last_exit"]
        wronged = sum(n["kind"] == "account" and n["id"] not in w.mules for n in c.nodes)
        reached = sum(n["kind"] == "account" and any(f["dst"] == n["id"] and f["t"] < th.t + c.report_at for f in c.base.frames) for n in c.nodes)
        # Demo cases are picked for a visible decision. The backtest uses every case.
        drained = c.base.taint and sum(v for a, v in c.base.taint.items() if is_exit(a)) > 0.35 * c.loss
        if 10 <= size <= 17 and last <= 235 and wronged and reached >= 3 and drained:
            c.title = f"Account ending {th.victim[-4:]}"
            picked.append(c)
            rings.add(th.ring)
    picked.sort(key=lambda c: -c.loss)
    for i, c in enumerate(picked):
        c.id = f"LH-{2401 + i}"
    return picked


def import_csv(text: str, reported: str, cid: str) -> Case:
    """Columns: id, time (ISO 8601), from, to, amount."""
    rows = list(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))
    if not rows:
        raise ValueError("The file has no rows.")
    missing = {"id", "time", "from", "to", "amount"} - set(rows[0])
    if missing:
        raise ValueError(f"Missing columns: {', '.join(sorted(missing))}.")
    txns, day0 = [], None
    parsed = []
    for i, r in enumerate(rows, 2):
        try:
            when, amount = datetime.fromisoformat(r["time"].strip()).replace(tzinfo=None), float(r["amount"])
        except (ValueError, AttributeError, TypeError):
            raise ValueError(f"Line {i}: time must be ISO 8601 and amount must be a number.") from None
        if not 0 < amount < 1e12:
            raise ValueError(f"Line {i}: amount must be above zero.")
        parsed.append((when, amount, r))
    day0 = min(p[0] for p in parsed).replace(hour=0, minute=0, second=0, microsecond=0)
    for when, amount, r in parsed:
        txns.append(Txn((when - day0).total_seconds() / 60, r["from"].strip(), r["to"].strip(), amount, False, r["id"].strip()))
    txns.sort(key=lambda x: x.t)
    ids = {s.strip() for s in reported.split(",") if s.strip()}
    hit = [x for x in txns if x.id in ids]
    if len(hit) != len(ids) or not hit:
        raise ValueError("Reported payment not found in the file.")
    if len({x.src for x in hit}) != 1:
        raise ValueError("All reported payments must come from the same account.")
    # Opening balances are unknown: use the smallest that makes the file possible.
    run, low = defaultdict(float), defaultdict(float)
    for x in txns:
        run[x.src] -= x.amount
        run[x.dst] += x.amount
        low[x.src] = min(low[x.src], run[x.src])
    return Case(cid, f"Account ending {hit[0].src[-4:]}", txns, {a: -v for a, v in low.items()}, hit[0].src, ids, hit[0].t)
