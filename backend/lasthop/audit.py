"""Append-only decision log. Each entry's hash covers the previous one, so any edit breaks the chain."""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path


class Audit:
    def __init__(self, path: Path | str):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        self.db.execute("create table if not exists log (n integer primary key, at text, body text, prev text, hash text)")

    @staticmethod
    def _hash(at, body, prev):
        return hashlib.sha256(f"{prev}|{at}|{body}".encode()).hexdigest()

    def add(self, entry: dict) -> dict:
        with self.lock:
            row = self.db.execute("select hash from log order by n desc limit 1").fetchone()
            prev = row[0] if row else "0" * 64
            at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            body = json.dumps(entry, sort_keys=True)
            digest = self._hash(at, body, prev)
            self.db.execute("insert into log (at, body, prev, hash) values (?,?,?,?)", (at, body, prev, digest))
            self.db.commit()
        return {"at": at, "hash": digest, **entry}

    def entries(self) -> dict:
        with self.lock:
            rows = self.db.execute("select n, at, body, prev, hash from log order by n").fetchall()
        prev, ok, out = "0" * 64, True, []
        for n, at, body, p, digest in rows:
            good = p == prev and self._hash(at, body, p) == digest
            ok &= good
            out.append({"n": n, "at": at, "hash": digest, "valid": good, **json.loads(body)})
            prev = digest
        return {"intact": ok, "entries": out[::-1]}
