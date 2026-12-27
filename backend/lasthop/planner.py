"""Choose which accounts to hold.

For every account the stolen money has reached, and every account it is likely
to reach next, we estimate how likely it is to be a mule and where its money
usually goes. The planner then greedily adds the hold with the best
    expected money saved  -  care x expected money locked from innocent people
until no hold is worth it or the hold budget runs out.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from .features import History
from .model import MuleModel
from .world import DAY, is_exit


@dataclass
class Candidate:
    account: str
    stolen_now: float
    p: float
    features: list[float]
    armed: bool  # no stolen money there yet; the lien triggers on arrival
    routes: dict[str, float] = field(default_factory=dict)
    hop: int = 0


def routes_of(h: History, a: str, t: float) -> dict[str, float]:
    """Where this account sends money shortly after receiving it."""
    w: dict[str, float] = defaultdict(float)
    ins = [x for x in h.ins(a, t, 25 * DAY) if x.amount >= 3000]
    for x in h.outs(a, t, 25 * DAY):
        if x.amount >= 800 and any(0 <= x.t - i.t <= 180 for i in ins):
            w["EXIT" if is_exit(x.dst) else x.dst] += x.amount ** 0.5
    total = sum(w.values())
    if not total:
        return {}
    unseen = 0.25  # share assumed to go somewhere we have never seen
    top = sorted(w.items(), key=lambda kv: -kv[1])[:8]
    return {k: (1 - unseen) * v / total for k, v in top}


def candidates(h: History, m: MuleModel, taint: dict[str, float], t: float, loss: float, victim: str, hops: int = 3) -> dict[str, Candidate]:
    # A trickle below 0.2% of the loss is noise, not a lead.
    floor = max(100.0, loss * 0.002)
    now = [a for a, v in taint.items() if v > floor and not is_exit(a) and a != victim]
    rows, keys = [], []
    for a in now:
        # Judge each account at its largest receipt in this case.
        got = [x for x in h.ins(a, t, 240) if x.amount > floor] or h.ins(a, t, 240)
        x = max(got, key=lambda x: x.amount)
        rows.append(h.features(x.src, a, x.amount, x.t))
        keys.append(a)
    found: dict[str, Candidate] = {}
    if rows:
        for a, f, p in zip(keys, rows, m.given_stolen(m.raw(rows))):
            found[a] = Candidate(a, taint[a], float(p), f, False)
    frontier = [c for c in found.values() if c.p > 0.4]
    # Mules that already emptied still tell us where the next money goes.
    for hop in range(1, hops + 1):
        rows, keys = [], []
        for c in frontier:
            c.routes = routes_of(h, c.account, t)
            for k, w in c.routes.items():
                if k != "EXIT" and k not in found and k not in keys and k != victim:
                    rows.append(h.features(c.account, k, max(1000.0, c.stolen_now * w or loss * 0.05), t))
                    keys.append(k)
        frontier = []
        if rows:
            for a, f, p in zip(keys, rows, m.given_stolen(m.raw(rows))):
                found[a] = Candidate(a, 0.0, float(p), f, True, hop=hop)
                if p > 0.4:
                    frontier.append(found[a])
    return found


def _saved(c: dict[str, Candidate], held: set[str]) -> tuple[float, dict[str, float]]:
    """Expected money caught, and expected stolen money arriving at each account."""
    arriving = {a: x.stolen_now for a, x in c.items()}
    flow = dict(arriving)
    caught = 0.0
    for _ in range(5):
        nxt: dict[str, float] = defaultdict(float)
        for a, v in flow.items():
            if v < 1:
                continue
            if a in held:
                caught += v
                continue
            for k, w in c[a].routes.items():
                if k in c:
                    nxt[k] += v * w * c[a].p
        for k, v in nxt.items():
            arriving[k] += v
        flow = nxt
    return caught, arriving


def plan(h: History, m: MuleModel, taint: dict[str, float], t: float, loss: float, victim: str, care: float = 1.0, budget: int = 8, already: set[str] | None = None) -> dict:
    c = candidates(h, m, taint, t, loss, victim)
    held = set(already or ()) & set(c)
    start = len(held)
    cost = max(150.0, 0.002 * loss)  # every hold is a request some bank must act on
    chosen: list[dict] = []
    base, _ = _saved(c, held)
    while len(held) - start < budget:
        best = None
        for a in c.keys() - held:
            val, arr = _saved(c, held | {a})
            harm = care * (1 - c[a].p) * arr[a]
            gain = val - base - harm - cost
            if best is None or gain > best[0]:
                best = (gain, a, val, arr[a])
        if best is None or best[0] <= 0:
            break
        _, a, val, arr = best
        chosen.append({"account": a, "saves": val - base, "expected_arrival": arr, "p": c[a].p, "armed": c[a].armed, "stolen_now": c[a].stolen_now, "why": m.explain(c[a].features)})
        held.add(a)
        base = val
    spared = [{"account": a, "p": x.p, "stolen_now": x.stolen_now, "why": m.explain(x.features)} for a, x in c.items() if a not in held and not x.armed]
    return {"holds": chosen, "spared": sorted(spared, key=lambda s: -s["stolen_now"]), "expected_saved": base, "considered": len(c)}
