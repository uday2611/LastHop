"""Write samples/transactions.csv, a file in the import format."""
import csv
from datetime import datetime, timedelta
from pathlib import Path

from .cases import demo_cases
from .world import make_world


def main():
    w = make_world(102)
    c = demo_cases(w, 1)[0]
    keep = c.shown | set(w.mules)
    rows = [x for x in w.txns if (x.src in keep or x.dst in keep)]
    out = Path(__file__).resolve().parents[2] / "samples" / "transactions.csv"
    out.parent.mkdir(exist_ok=True)
    with out.open("w", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["id", "time", "from", "to", "amount"])
        for x in rows:
            wr.writerow([x.id, (datetime(2026, 11, 1) + timedelta(minutes=x.t)).isoformat(timespec="milliseconds"), x.src, x.dst, x.amount])
    (out.parent / "reported.txt").write_text(",".join(sorted(c.stolen_ids)))
    print(len(rows), "rows; reported payments:", sorted(c.stolen_ids))


if __name__ == "__main__":
    main()
