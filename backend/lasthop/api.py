from __future__ import annotations

import json
import os
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .audit import Audit
from .cases import BANK_LAG, Case, demo_cases, import_csv
from .model import PATH, MuleModel
from .world import make_world

ROOT = Path(__file__).resolve().parent.parent
MAX_UPLOAD = 20 * 1024 * 1024
state: dict = {}


@asynccontextmanager
async def boot(_: FastAPI):
    if not PATH.exists():
        raise RuntimeError("No trained model found. Run: python -m lasthop.train")
    state["model"] = MuleModel.load()
    state["cases"] = OrderedDict((c.id, c) for c in demo_cases(make_world(101)))
    state["audit"] = Audit(os.environ.get("LASTHOP_DB", ROOT / "audit.db"))
    state["imports"] = 0
    yield


app = FastAPI(title="LastHop", version="1.0.0", lifespan=boot)


class HoldIn(BaseModel):
    account: str = Field(max_length=64)
    t: float = Field(ge=0, le=240)


class PlanIn(BaseModel):
    t: float = Field(ge=0, le=240)
    care: float = Field(1.0, ge=0, le=5)
    budget: int = Field(8, ge=1, le=20)
    holds: list[HoldIn] = Field([], max_length=50)


class SimIn(BaseModel):
    holds: list[HoldIn] = Field([], max_length=50)


class CommitIn(BaseModel):
    t: float = Field(ge=0, le=240)
    accounts: list[str] = Field(min_length=1, max_length=50)
    officer: str = Field(min_length=1, max_length=80)


def get(cid: str) -> Case:
    c = state["cases"].get(cid)
    if not c:
        raise HTTPException(404, "Case not found")
    return c


@app.get("/api/health")
def health():
    return {"ok": True, "cases": len(state["cases"])}


@app.get("/api/cases")
def cases():
    return [c.summary() for c in state["cases"].values()]


@app.post("/api/cases/import")
async def upload(reported: str = Form(max_length=500), file: UploadFile = File()):
    raw = await file.read(MAX_UPLOAD + 1)
    if len(raw) > MAX_UPLOAD:
        raise HTTPException(413, "The file is larger than 20 MB.")
    try:
        c = import_csv(raw.decode("utf-8"), reported, f"IMP-{state['imports'] + 1}")
    except UnicodeDecodeError:
        raise HTTPException(422, "The file must be UTF-8 text.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    state["imports"] += 1
    old = [k for k in state["cases"] if k.startswith("IMP-")]
    if len(old) >= 5:
        del state["cases"][old[0]]
    state["cases"][c.id] = c
    return c.summary()


@app.get("/api/cases/{cid}")
def case(cid: str):
    return get(cid).detail()


@app.post("/api/cases/{cid}/plan")
def make_plan(cid: str, q: PlanIn):
    return get(cid).plan(q.t, [h.model_dump() for h in q.holds], state["model"], q.care, q.budget)


@app.post("/api/cases/{cid}/simulate")
def simulate(cid: str, q: SimIn):
    return get(cid).simulate([h.model_dump() for h in q.holds], state["model"])


@app.post("/api/cases/{cid}/commit")
def commit(cid: str, q: CommitIn):
    """Record an officer's approval and draft one request per bank."""
    from .world import bank_of

    c = get(cid)
    known = set(c.history.inn) | set(c.history.out)
    if not set(q.accounts) <= known:
        raise HTTPException(422, "Unknown account in the request.")
    entry = state["audit"].add({"case": cid, "minute": round(q.t, 1), "accounts": q.accounts, "officer": q.officer, "action": "lien on stolen money"})
    banks: dict[str, list[str]] = {}
    for a in q.accounts:
        banks.setdefault(bank_of(a), []).append(a)
    orders = [{"bank": b, "accounts": a, "text": f"To: {b}, nodal officer\nCase: {cid}\n\nPlease mark a lien on money traced to the reported payment in:\n" + "\n".join(f"  {x}" for x in a) + "\n\nApply it to stolen money already there and to any that arrives later. Do not freeze the rest of the account.\n\nApproved by: " + q.officer + f"\nRecord: {entry['hash'][:16]}\n"} for b, a in banks.items()]
    return {"entry": entry, "orders": orders, "effective": q.t + BANK_LAG}


@app.get("/api/audit")
def audit():
    return state["audit"].entries()


@app.get("/api/metrics")
def metrics():
    return json.loads((ROOT / "models" / "metrics.json").read_text())


dist = ROOT.parent / "frontend" / "dist"
if dist.exists():
    app.mount("/", StaticFiles(directory=dist, html=True), name="ui")
