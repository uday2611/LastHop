from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .audit import Audit
from .cases import BANK_LAG, Case, demo_cases, import_csv
from .model import PATH, MuleModel
from .world import make_world

ROOT = Path(__file__).resolve().parent.parent
# On a public site each visitor sees only their own uploads and history.
PUBLIC = os.environ.get("LASTHOP_PUBLIC") == "1"
MAX_MB = 5 if PUBLIC else 20
MAX_UPLOAD = MAX_MB * 1024 * 1024
MAX_IMPORTS = 5  # kept in memory, across all visitors
state: dict = {}


@asynccontextmanager
async def boot(_: FastAPI):
    if not PATH.exists():
        raise RuntimeError("No trained model found. Run: python -m lasthop.train")
    state["model"] = MuleModel.load()
    state["cases"] = OrderedDict((c.id, c) for c in demo_cases(make_world(101)))
    state["audit"] = Audit(os.environ.get("LASTHOP_DB", ROOT / "audit.db"))
    state["imports"] = 0
    state["owner"] = {}
    yield


app = FastAPI(title="LastHop", version="1.0.0", lifespan=boot)


@app.middleware("http")
async def visitor(request: Request, call_next):
    """Give each browser a random ID, so public visitors are kept apart."""
    request.state.visitor = ""
    if not PUBLIC:
        return await call_next(request)
    sid = request.cookies.get("visitor", "")
    known = re.fullmatch(r"[\w-]{43}", sid)
    if not known:
        sid = secrets.token_urlsafe(32)
    request.state.visitor = sid
    response = await call_next(request)
    if not known and request.url.path.startswith("/api/"):
        https = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
        response.set_cookie("visitor", sid, max_age=30 * 86400, httponly=True, samesite="lax", secure=https)
    return response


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


def mine(cid: str, request: Request) -> bool:
    return state["owner"].get(cid, request.state.visitor) == request.state.visitor


def get(cid: str, request: Request) -> Case:
    c = state["cases"].get(cid)
    if not c or not mine(cid, request):
        raise HTTPException(404, "Case not found")
    return c


@app.get("/api/health")
def health():
    return {"ok": True, "cases": len(state["cases"])}


@app.get("/api/cases")
def cases(request: Request):
    return [c.summary() for c in state["cases"].values() if mine(c.id, request)]


@app.post("/api/cases/import")
async def upload(request: Request, reported: str = Form(max_length=500), file: UploadFile = File()):
    raw = await file.read(MAX_UPLOAD + 1)
    if len(raw) > MAX_UPLOAD:
        raise HTTPException(413, f"The file is larger than {MAX_MB} MB.")
    try:
        c = import_csv(raw.decode("utf-8"), reported, f"IMP-{state['imports'] + 1}")
    except UnicodeDecodeError:
        raise HTTPException(422, "The file must be UTF-8 text.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    state["imports"] += 1
    old = [k for k in state["cases"] if k.startswith("IMP-")]
    if len(old) >= MAX_IMPORTS:
        del state["cases"][old[0]]
        state["owner"].pop(old[0], None)
    state["owner"][c.id] = request.state.visitor
    state["cases"][c.id] = c
    return c.summary()


@app.get("/api/cases/{cid}")
def case(cid: str, request: Request):
    return get(cid, request).detail()


@app.post("/api/cases/{cid}/plan")
def make_plan(cid: str, q: PlanIn, request: Request):
    return get(cid, request).plan(q.t, [h.model_dump() for h in q.holds], state["model"], q.care, q.budget)


@app.post("/api/cases/{cid}/simulate")
def simulate(cid: str, q: SimIn, request: Request):
    return get(cid, request).simulate([h.model_dump() for h in q.holds], state["model"])


@app.post("/api/cases/{cid}/commit")
def commit(cid: str, q: CommitIn, request: Request):
    """Record an officer's approval and draft one request per bank."""
    from .world import bank_of

    c = get(cid, request)
    known = set(c.history.inn) | set(c.history.out)
    if not set(q.accounts) <= known:
        raise HTTPException(422, "Unknown account in the request.")
    record = {"case": cid, "minute": round(q.t, 1), "accounts": q.accounts, "officer": q.officer, "action": "lien on stolen money"}
    if PUBLIC:
        record["visitor"] = tag(request)
    entry = state["audit"].add(record)
    entry.pop("visitor", None)
    banks: dict[str, list[str]] = {}
    for a in q.accounts:
        banks.setdefault(bank_of(a), []).append(a)
    orders = [{"bank": b, "accounts": a, "text": f"To: {b}, nodal officer\nCase: {cid}\n\nPlease mark a lien on money traced to the reported payment in:\n" + "\n".join(f"  {x}" for x in a) + "\n\nApply it to stolen money already there and to any that arrives later. Do not freeze the rest of the account.\n\nApproved by: " + q.officer + f"\nRecord: {entry['hash'][:16]}\n"} for b, a in banks.items()]
    return {"entry": entry, "orders": orders, "effective": q.t + BANK_LAG}


def tag(request: Request) -> str:
    return hashlib.sha256(request.state.visitor.encode()).hexdigest()


@app.get("/api/audit")
def audit(request: Request):
    log = state["audit"].entries()
    if PUBLIC:
        log["entries"] = [e for e in log["entries"] if e.pop("visitor", None) == tag(request)]
    return log


@app.get("/api/metrics")
def metrics():
    return json.loads((ROOT / "models" / "metrics.json").read_text())


dist = ROOT.parent / "frontend" / "dist"
if dist.exists():
    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        return FileResponse(dist / "lasthop.svg", media_type="image/svg+xml")

    app.mount("/", StaticFiles(directory=dist, html=True), name="ui")
