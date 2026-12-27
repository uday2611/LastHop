
import pytest
from fastapi.testclient import TestClient

from lasthop.engine import Hold, outcome, replay
from lasthop.features import History
from lasthop.world import Txn, make_world

CHAIN = [Txn(0, "V", "A", 1000, True, "x"), Txn(10, "A", "B", 900, True, "y"), Txn(20, "B", "ATM1", 900, True, "z")]
BAL = {"V": 5000.0, "A": 100.0, "B": 100.0}


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    import os
    os.environ["LASTHOP_DB"] = str(tmp_path_factory.mktemp("db") / "audit.db")
    from lasthop.api import app
    with TestClient(app) as c:
        yield c


def test_money_is_conserved():
    r = replay(CHAIN, BAL, {"x"}, [], 100)
    assert sum(r.balance.values()) == pytest.approx(5200)
    assert sum(r.taint.values()) == pytest.approx(1000)


def test_lien_stops_onward_flow_but_leaves_clean_money():
    window = CHAIN[:1] + [Txn(5, "A", "SHOP", 80, False, "own")] + CHAIN[1:]
    r = replay(window, BAL, {"x"}, [Hold("A", 2)], 100)
    assert r.locked["A"] == pytest.approx(1000)
    assert r.balance["SHOP"] == pytest.approx(80) and r.taint["SHOP"] == 0
    assert r.taint.get("ATM1", 0) == 0


def test_armed_lien_catches_money_on_arrival():
    r = replay(CHAIN, BAL, {"x"}, [Hold("B", 1)], 100)
    o = outcome(r, 1000, lambda a: False)
    assert o["recovered"] == pytest.approx(r.locked["B"]) and o["recovered"] > 800
    assert o["cashed_out"] == 0


def test_features_never_look_ahead():
    w = make_world(5, n=300, rings=2)
    x = next(x for x in w.txns if x.illicit)
    full = History(w.txns).features(x.src, x.dst, x.amount, x.t)
    past = History([y for y in w.txns if y.t < x.t]).features(x.src, x.dst, x.amount, x.t)
    assert full == past


def test_plan_beats_doing_nothing(client):
    for c in client.get("/api/cases").json():
        p = client.post(f"/api/cases/{c['id']}/plan", json={"t": 15}).json()
        holds = [{"account": h["account"], "t": 17} for h in p["holds"]]
        s = client.post(f"/api/cases/{c['id']}/simulate", json={"holds": holds}).json()
        for o in (s["outcome"], s["without"]):
            assert o["recovered"] + o["cashed_out"] + o["with_innocent"] + o["still_loose"] == pytest.approx(o["loss"], rel=1e-6)
        assert s["outcome"]["cashed_out"] <= s["without"]["cashed_out"]


def test_plan_ignores_payments_already_stopped(client):
    c = client.get("/api/cases").json()[0]["id"]
    first = client.post(f"/api/cases/{c}/plan", json={"t": 10}).json()["holds"]
    held = [{"account": h["account"], "t": 12} for h in first]
    again = client.post(f"/api/cases/{c}/plan", json={"t": 40, "holds": held}).json()
    assert not {h["account"] for h in again["holds"]} & {h["account"] for h in held}


def test_screen_balances_match_the_trace(client):
    from lasthop.api import state
    for c in state["cases"].values():
        lv = {c.victim: c.loss}
        for f in c.simulate([], state["model"])["frames"]:
            lv[f["src"]] = lv.get(f["src"], 0) - f["stolen"]
            lv[f["dst"]] = lv.get(f["dst"], 0) + f["stolen"]
        for n in c.nodes:
            if n["kind"] == "account":
                assert lv.get(n["id"], 0) == pytest.approx(c.base.taint[n["id"]], abs=50)


def test_audit_detects_tampering(tmp_path):
    from lasthop.audit import Audit
    a = Audit(tmp_path / "a.db")
    a.add({"case": "1"}), a.add({"case": "2"})
    assert a.entries()["intact"]
    a.db.execute("update log set body = ? where n = 1", ('{"case": "9"}',))
    assert not a.entries()["intact"]


def test_public_visitors_are_kept_apart(client, monkeypatch):
    from pathlib import Path

    from lasthop import api
    monkeypatch.setattr(api, "PUBLIC", True)
    samples = Path(__file__).resolve().parents[2] / "samples"
    a, b = TestClient(api.app), TestClient(api.app)  # no "with": the app is already running
    up = a.post("/api/cases/import", data={"reported": (samples / "reported.txt").read_text().strip()},
                files={"file": ("t.csv", (samples / "transactions.csv").read_bytes())})
    assert up.status_code == 200, up.text
    cid = up.json()["id"]
    assert cid in [c["id"] for c in a.get("/api/cases").json()]
    assert cid not in [c["id"] for c in b.get("/api/cases").json()]
    assert b.get(f"/api/cases/{cid}").status_code == 404
    r = a.post(f"/api/cases/{cid}/commit", json={"t": 10, "accounts": [up.json()["victim"]], "officer": "Asha"})
    assert r.status_code == 200 and "visitor" not in r.json()["entry"]
    seen = a.get("/api/audit").json()
    assert seen["intact"] and [e["officer"] for e in seen["entries"]] == ["Asha"] and "visitor" not in seen["entries"][0]
    assert b.get("/api/audit").json()["entries"] == []


def test_import_errors_are_readable(client):
    r = client.post("/api/cases/import", data={"reported": "1"}, files={"file": ("a.csv", "id,time\n1,2")})
    assert r.status_code == 422 and "Missing columns" in r.json()["detail"]
