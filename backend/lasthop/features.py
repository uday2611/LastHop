"""Causal behaviour features. Every value uses only transactions before `t`."""
from __future__ import annotations

import math
from bisect import bisect_left
from collections import defaultdict

from .world import DAY, Txn, is_exit

FEATURES = {
    "amount_log": "Payment size",
    "amount_vs_usual": "Size compared with usual receipts",
    "days_known": "Days since the account was first seen",
    "receipts_total": "Receipts ever seen",
    "receipts_1h": "Receipts in the last hour",
    "senders_24h": "Different senders in 24 hours",
    "payees_24h": "Different payees in 24 hours",
    "new_sender": "First payment from this sender",
    "out_in_7d": "Share of incoming money sent on in 7 days",
    "dwell_min": "Minutes money usually stays",
    "exit_share_7d": "Share of outgoing money cashed out",
    "idle_days": "Days idle before this payment",
    "hour": "Hour of day",
    "sender_wait": "Minutes the sender held money before passing it on",
    "sender_passed": "Share of the sender's last receipts passed on",
    "sender_days_known": "Days since the sender was first seen",
}
NAMES = list(FEATURES)


class History:
    """Per-account, time-ordered index that can be queried as of any moment."""

    def __init__(self, txns: list[Txn]):
        self.inn: dict[str, list[Txn]] = defaultdict(list)
        self.out: dict[str, list[Txn]] = defaultdict(list)
        self.tin: dict[str, list[float]] = defaultdict(list)
        self.tout: dict[str, list[float]] = defaultdict(list)
        for x in txns:
            self.inn[x.dst].append(x)
            self.tin[x.dst].append(x.t)
            self.out[x.src].append(x)
            self.tout[x.src].append(x.t)

    def _win(self, rows, times, a, t, span):
        ts = times.get(a)
        if not ts:
            return []
        return rows[a][bisect_left(ts, t - span):bisect_left(ts, t)]

    def ins(self, a, t, span=1e9):
        return self._win(self.inn, self.tin, a, t, span)

    def outs(self, a, t, span=1e9):
        return self._win(self.out, self.tout, a, t, span)

    def first_seen(self, a, t):
        c = [ts[0] for ts in (self.tin.get(a), self.tout.get(a)) if ts and ts[0] < t]
        return min(c) if c else t

    def features(self, src: str, dst: str, amount: float, t: float) -> list[float]:
        ins = self.ins(dst, t, 14 * DAY)
        i7 = [x for x in ins if x.t >= t - 7 * DAY]
        o7 = self.outs(dst, t, 7 * DAY)
        usual = sorted(x.amount for x in ins)
        med = usual[len(usual) // 2] if usual else amount
        in7, out7 = sum(x.amount for x in i7), sum(x.amount for x in o7)
        # How long money rests: wait from each sizeable receipt to the next payment out.
        ot = self.tout.get(dst, [])
        waits = []
        for x in i7[-12:]:
            if x.amount >= 2000:
                j = bisect_left(ot, x.t)
                if j < len(ot) and ot[j] < t:
                    waits.append(ot[j] - x.t)
        waits.sort()
        last = max([x.t for x in ins[-1:]] + [x.t for x in o7[-1:]], default=t)
        s_in = self.ins(src, t, DAY)
        s_out = self.outs(src, t, DAY)
        s_in_sum = sum(x.amount for x in s_in)
        return [
            math.log1p(amount),
            math.log((amount + 100) / (med + 100)),
            (t - self.first_seen(dst, t)) / DAY,
            math.log1p(len(self.ins(dst, t))),
            sum(x.t >= t - 60 for x in i7),
            len({x.src for x in i7 if x.t >= t - DAY}),
            len({x.dst for x in o7 if x.t >= t - DAY}),
            float(all(x.src != src for x in ins)),
            min(out7 / in7, 3.0) if in7 else 0.0,
            waits[len(waits) // 2] if waits else 5000.0,
            sum(x.amount for x in o7 if is_exit(x.dst)) / out7 if out7 else 0.0,
            (t - last) / DAY,
            (t % DAY) / 60,
            min(t - s_in[-1].t, 1440.0) if s_in else 1440.0,
            min((sum(x.amount for x in s_out) + amount) / s_in_sum, 3.0) if s_in_sum else 3.0,
            (t - self.first_seen(src, t)) / DAY,
        ]
