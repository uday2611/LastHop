"""Mule-receipt classifier, case-conditional calibration and explanations."""
from __future__ import annotations

from pathlib import Path

import joblib
import numpy as np

from .features import FEATURES, NAMES

PATH = Path(__file__).resolve().parent.parent / "models" / "mule_model.joblib"


def logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


class MuleModel:
    def __init__(self, clf, calibrator, reference: np.ndarray):
        self.clf, self.cal, self.reference = clf, calibrator, reference

    def raw(self, rows) -> np.ndarray:
        return self.clf.predict_proba(np.asarray(rows, float))[:, 1]

    def given_stolen(self, raw) -> np.ndarray:
        """P(mule | this account received reported stolen money, score)."""
        return self.cal.predict_proba(logit(np.asarray(raw)).reshape(-1, 1))[:, 1]

    def explain(self, row, top: int = 3) -> list[dict]:
        """Swap each feature for its typical innocent value and see how far the score moves."""
        row = np.asarray(row, float)
        batch = np.tile(row, (len(NAMES) + 1, 1))
        for i in range(len(NAMES)):
            batch[i + 1, i] = self.reference[i]
        z = logit(self.raw(batch))
        push = z[0] - z[1:]
        order = np.argsort(-np.abs(push))[:top]
        return [{"feature": NAMES[i], "label": FEATURES[NAMES[i]], "value": float(row[i]), "typical": float(self.reference[i]), "push": float(push[i])} for i in order]

    def save(self, path: Path = PATH):
        path.parent.mkdir(exist_ok=True)
        joblib.dump({"clf": self.clf, "cal": self.cal, "reference": self.reference}, path)

    @classmethod
    def load(cls, path: Path = PATH) -> "MuleModel":
        d = joblib.load(path)
        return cls(d["clf"], d["cal"], d["reference"])
