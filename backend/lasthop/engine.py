"""Replay a payments window with holds applied, tracking stolen money pro rata.

`Hold.mode`
  lien    locks only stolen money, now and as it arrives. The holder keeps
          full use of everything else.
  freeze  locks the entire balance (how accounts are usually frozen today).
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from .world import Txn, is_exit

WINDOW = 240.0  # minutes simulated after a theft


@dataclass(slots=True)
class Hold:
    account: str
    t: float
    mode: str = "lien"


@dataclass
class Replay:
    frames: list[dict] = field(default_factory=list)
    executed: list[Txn] = field(default_factory=list)
    balance: dict[str, float] = field(default_factory=dict)
    taint: dict[str, float] = field(default_factory=dict)
    locked: dict[str, float] = field(default_factory=dict)
    frozen: dict[str, float] = field(default_factory=dict)  # clean money caught by full freezes


def balances_before(txns: list[Txn], opening: dict[str, float], t: float) -> dict[str, float]:
    bal = defaultdict(float, opening)
    for x in txns:
        if x.t >= t:
            break
        amt = min(x.amount, bal[x.src])
        bal[x.src] -= amt
        bal[x.dst] += amt
    return bal


def replay(window: list[Txn], balance: dict[str, float], stolen_ids: set[str], holds: list[Hold], until: float) -> Replay:
    """`stolen_ids` are the reported payments; everything else is inferred."""
    bal = defaultdict(float, balance)
    taint, locked, loot = defaultdict(float), defaultdict(float), defaultdict(float)
    held: dict[str, str] = {}
    pending = sorted(holds, key=lambda h: h.t)
    r = Replay()

    def apply(t):
        while pending and pending[0].t <= t:
            h = pending.pop(0)
            held[h.account] = h.mode
            locked[h.account] = taint[h.account]

    for x in window:
        if x.t > until:
            break
        apply(x.t)
        mode = held.get(x.src)
        stolen = x.id in stolen_ids
        free = 0.0 if mode == "freeze" else max(0.0, bal[x.src] - locked[x.src])
        amt = min(x.amount, free)
        if x.illicit and not stolen:  # a mule can only pass on what reached them
            amt = 0.0 if mode else min(amt, loot[x.src])
        if stolen:  # a reported payment really cleared, whatever we think the balance was
            moved = amt = x.amount
            bal[x.src] = max(bal[x.src], amt)
        else:
            loose = taint[x.src] - locked[x.src]
            moved = amt * min(1.0, max(0.0, loose) / free) if free > 0 else 0.0
        bal[x.src] -= amt
        bal[x.dst] += amt
        if not stolen:
            taint[x.src] -= moved
        taint[x.dst] += moved
        if x.illicit:
            loot[x.dst] += amt
            if not stolen:
                loot[x.src] -= amt
        if x.dst in held:
            locked[x.dst] += moved
        if amt > 0:
            r.executed.append(Txn(x.t, x.src, x.dst, amt, x.illicit, x.id))
        blocked = x.amount - amt if mode and x.amount - amt > 1 else 0.0
        if moved > 1 or blocked:
            r.frames.append({"id": x.id, "t": x.t, "src": x.src, "dst": x.dst, "amount": amt, "stolen": moved, "blocked": blocked})
    apply(until)
    r.balance, r.taint, r.locked = dict(bal), dict(taint), dict(locked)
    r.frozen = {a: max(0.0, bal[a] - locked[a]) for a, m in held.items() if m == "freeze"}
    return r


def outcome(r: Replay, loss: float, innocent) -> dict:
    """Where every stolen rupee ended up. Buckets always sum to the loss."""
    out = {"loss": loss, "recovered": 0.0, "cashed_out": 0.0, "with_innocent": 0.0, "still_loose": 0.0}
    for a, v in r.taint.items():
        lock = min(v, r.locked.get(a, 0.0))
        out["recovered"] += lock
        rest = v - lock
        out["cashed_out" if is_exit(a) else "with_innocent" if innocent(a) else "still_loose"] += rest
    # Any stolen money, or any whole account, taken from somebody who did nothing wrong.
    hit = {a for a, v in r.locked.items() if v > 1 and innocent(a)} | {a for a in r.frozen if innocent(a)}
    out["innocent_accounts"] = len(hit)
    out["innocent_locked"] = sum(r.locked.get(a, 0.0) + r.frozen.get(a, 0.0) for a in hit)
    return out
