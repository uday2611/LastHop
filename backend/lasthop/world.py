"""Synthetic instant-payments world.

Real mule-account data cannot be shared publicly, so LastHop trains and is
tested on simulated banks. The simulator deliberately includes innocent
accounts that look guilty: payment agents that forward money within minutes,
one-off vehicle sales, brand new accounts, and shops that unknowingly get paid
with stolen money.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

DAY = 1440.0
DAYS = 30
BANKS = ["Meridian", "Harbour Union", "Northgate", "Sahyadri Co-op", "Lotus Digital", "Crown Savings"]


@dataclass(slots=True)
class Txn:
    t: float  # minutes since the start of the world
    src: str
    dst: str
    amount: float
    illicit: bool = False  # simulator ground truth, never shown to the model
    id: str = ""


@dataclass
class Theft:
    t: float
    victim: str
    amount: float
    ring: int
    txn_id: str = ""


@dataclass
class World:
    seed: int
    kinds: dict[str, str]
    opening: dict[str, float]
    mules: set[str]
    txns: list[Txn] = field(default_factory=list)
    thefts: list[Theft] = field(default_factory=list)


def is_exit(a: str) -> bool:
    return a.startswith(("ATM", "EXCH"))


def bank_of(a: str) -> str:
    return BANKS[sum(ord(c) * (i + 1) for i, c in enumerate(a)) % len(BANKS)]


def _legit(rng, ids, kinds, opened):
    out: list[Txn] = []
    by = {k: [a for a in ids if kinds[a] == k] for k in ("shop", "agent", "employer")}
    people = [a for a in ids if kinds[a] in ("salaried", "student", "retired")]

    def add(t, s, d, amt):
        if s != d and 0 <= t < DAYS * DAY and t >= opened.get(s, 0) and t >= opened.get(d, 0):
            out.append(Txn(float(t), s, d, float(round(amt, 2))))

    def clock():  # daytime-weighted minute of day
        return float(np.clip(rng.normal(14.5, 4.2), 0.2, 23.8) * 60)

    for a in people:
        k = kinds[a]
        shops = rng.choice(by["shop"], 5, replace=False)
        friends = rng.choice(people, 6, replace=False)
        boss = rng.choice(by["employer"])
        pay = {"salaried": rng.lognormal(10.7, 0.45), "student": rng.lognormal(9.1, 0.4), "retired": rng.lognormal(10.1, 0.4)}[k]
        for d0 in (0, 29):
            add(d0 * DAY + rng.uniform(540, 700), boss, a, pay)
        add(rng.integers(1, 6) * DAY + clock(), a, friends[0], pay * rng.uniform(0.15, 0.35))
        for d in range(DAYS):
            for _ in range(rng.poisson(0.9)):
                add(d * DAY + clock(), a, rng.choice(shops), rng.lognormal(5.9, 0.9))
            if rng.random() < 0.22:
                add(d * DAY + clock(), a, rng.choice(friends), rng.lognormal(6.8, 0.9))
            if rng.random() < 0.07:
                add(d * DAY + clock(), a, f"ATM{rng.integers(40):02d}", 500 * rng.integers(1, 20))
            if rng.random() < 0.004:
                add(d * DAY + clock(), a, "EXCH0", rng.lognormal(8, 0.8))
        # One-off: sells a vehicle or gets a loan, then moves the money on quickly.
        if rng.random() < 0.16:
            t = rng.integers(2, DAYS - 1) * DAY + clock()
            amt = rng.lognormal(11.3, 0.7)
            add(t, rng.choice(by["employer"]) if rng.random() < 0.5 else rng.choice(people), a, amt)
            t += rng.exponential(90) + 3
            for f in rng.dirichlet(np.ones(rng.integers(1, 4))):
                add(t, a, rng.choice(people + by["shop"]), amt * f * 0.95)
                t += rng.exponential(12)

    # Payment agents: legitimate pass-through, the hardest innocents to clear.
    for a in by["agent"]:
        principal = rng.choice(ids, 3, replace=False)
        for d in range(DAYS):
            for _ in range(rng.poisson(5)):
                t, amt = d * DAY + clock(), rng.lognormal(8.6, 1.0)
                add(t, rng.choice(people), a, amt)
                t += rng.exponential(25) + 1
                dst = f"ATM{rng.integers(40):02d}" if rng.random() < 0.3 else rng.choice(principal)
                add(t, a, dst, amt * 0.985)
    for a in by["shop"]:
        supplier = rng.choice(by["shop"], 2, replace=False)
        for d in range(0, DAYS, 3):
            add(d * DAY + clock(), a, rng.choice(supplier), rng.lognormal(8.6, 0.7))
    return out


def _theft(rng, t0, victim, amount, ring, plan):
    """One scam payment and its onward cascade through the ring."""
    txns: list[Txn] = []
    pace = ring["pace"]
    shops, people = plan
    gap = lambda m: float(rng.exponential(m * pace) + 0.8)

    def forward(node, amt, t, layer):
        amt *= 1 - rng.uniform(0.02, 0.08)  # the mule's cut stays behind
        t += gap(6 + 3 * layer)
        if layer < 2 and not (layer == 1 and rng.random() < 0.2):
            prefs = ring["next"][node]
            n = min(len(prefs), int(rng.integers(2, 4)))
            picks = list(prefs[:n])
            if rng.random() < 0.3:
                picks[-1] = rng.choice(ring["layers"][layer + 1])
            for p, f in zip(dict.fromkeys(picks), rng.dirichlet(np.ones(len(set(picks))) * 4)):
                if amt * f > 800:
                    txns.append(Txn(t, node, str(p), round(amt * f, 2), True))
                    forward(str(p), amt * f, t, layer + 1)
                    t += gap(2)
            return
        if rng.random() < 0.38:  # some of it is spent with somebody innocent
            f = rng.uniform(0.15, 0.4)
            who = rng.choice(shops) if rng.random() < 0.7 else rng.choice(people)
            txns.append(Txn(t, node, str(who), round(amt * f, 2), True))
            amt *= 1 - f
            t += gap(4)
        parts = int(rng.integers(1, 4))
        crypto = rng.random() < 0.35
        for f in rng.dirichlet(np.ones(parts) * 5):
            dst = "EXCH0" if crypto else f"ATM{rng.integers(40):02d}"
            txns.append(Txn(t, node, dst, round(amt * f, 2), True))
            t += gap(5)

    heads = ring["layers"][0]
    k = min(len(heads), int(rng.integers(1, 3)))
    t = t0
    for h, f in zip(rng.choice(heads, k, replace=False), rng.dirichlet(np.ones(k) * 6)):
        txns.append(Txn(t, victim, str(h), round(amount * f, 2), True))
        forward(str(h), amount * f, t, 0)
        t += float(rng.uniform(0.5, 3))
    return txns


def make_world(seed: int, n: int = 1500, rings: int = 14) -> World:
    rng = np.random.default_rng(seed)
    ids = [f"{seed}{i:04d}" for i in range(n)]
    kinds = {a: str(rng.choice(["salaried", "student", "retired", "shop", "agent", "employer"], p=[0.5, 0.17, 0.12, 0.15, 0.04, 0.02])) for a in ids}
    opened = {a: float(rng.uniform(3, 27) * DAY) for a in ids if kinds[a] in ("salaried", "student") and rng.random() < 0.08}
    pool = [a for a in ids if kinds[a] in ("student", "salaried")]
    rng.shuffle(pool)
    mules: set[str] = set()
    ring_list = []
    for _ in range(rings):
        layers = []
        for size in (rng.integers(1, 3), rng.integers(3, 6), rng.integers(4, 7)):
            layer = [pool.pop() for _ in range(size)]
            for a in layer:
                opened.pop(a, None)
                if rng.random() < 0.4:  # freshly opened for the job
                    opened[a] = float(rng.uniform(0, 7) * DAY)
            layers.append(layer)
            mules.update(layer)
        nxt = {a: list(rng.permutation(layers[i + 1])[:3]) for i in (0, 1) for a in layers[i]}
        ring_list.append({"layers": layers, "next": nxt, "pace": float(rng.uniform(0.7, 4.0))})

    txns = _legit(rng, ids, kinds, opened)
    opening = {a: float(rng.lognormal(9.6, 1.0)) for a in ids}
    for a in ids:
        if kinds[a] == "employer":
            opening[a] = 5e7
        elif kinds[a] in ("shop", "agent"):
            opening[a] += 40000
        elif a in mules:
            opening[a] = float(rng.uniform(100, 4000))
    shops = [a for a in ids if kinds[a] == "shop"]
    people = [a for a in ids if kinds[a] in ("salaried", "retired") and a not in mules]
    thefts = []
    for r, ring in enumerate(ring_list):
        for d in sorted(rng.choice(np.arange(8, 29), int(rng.integers(3, 6)), replace=False)):
            victim = str(rng.choice(people))
            amount = float(np.clip(rng.lognormal(12.2, 0.7), 30000, 1500000))
            t0 = float(d * DAY + np.clip(rng.normal(15, 3.5), 7, 22) * 60)
            opening[victim] += amount
            cascade = _theft(rng, t0, victim, amount, ring, (shops, people))
            txns += cascade
            thefts.append(Theft(t0, victim, amount, r, ""))
    txns.sort(key=lambda x: x.t)
    for i, x in enumerate(txns):
        x.id = f"T{i:06d}"
    first = {(x.src, x.t): x.id for x in txns if x.illicit}
    for th in thefts:
        th.txn_id = first[(th.victim, th.t)]
    return World(seed, kinds, opening, mules, txns, sorted(thefts, key=lambda x: x.t))
