"""How large a market move is: the only thresholds used by movers, convergences and supply-chain signals.

Rates, spreads, inflation and VIX are compared in points, everything else in percent. A 10-year yield
going from 4.20 to 4.21 is 0.01 points (noise), not "0.24", which would be above a 0.10 threshold.
"""
from typing import Dict, NamedTuple


class Threshold(NamedTuple):
    notable: float
    significant: float
    in_points: bool = False


THRESHOLDS: Dict[str, Threshold] = {
    "RATES":       Threshold(0.05, 0.10, in_points=True),
    "CREDIT_RISK": Threshold(0.05, 0.15, in_points=True),
    "INFLATION":   Threshold(0.03, 0.08, in_points=True),
    "VOLATILITY":  Threshold(1.0, 3.0, in_points=True),
    "COMMODITIES": Threshold(1.0, 2.0),
    "FX":          Threshold(0.5, 1.0),
    "INDICES":     Threshold(0.5, 1.5),
    "ECONOMY":     Threshold(0.1, 0.3),
    "SHIPPING":    Threshold(0.5, 1.5),
    "CRYPTO":      Threshold(2.0, 5.0),
}
DEFAULT = Threshold(0.5, 1.5)


def change_pct(value: float, previous: float) -> float:
    return (value - previous) / abs(previous) * 100


def move_size(category: str, value: float, previous: float) -> float:
    """Size of the move divided by the category's significant threshold: 1 or more is significant."""
    threshold = THRESHOLDS.get(category, DEFAULT)
    change = value - previous if threshold.in_points else change_pct(value, previous)
    return abs(change) / threshold.significant


def materiality_level(category: str, value: float, previous: float) -> str:
    """'noise' | 'notable' | 'significant'."""
    threshold = THRESHOLDS.get(category, DEFAULT)
    size = move_size(category, value, previous) + 1e-9  # 4.30 - 4.20 is 0.0999...
    if size >= 1:
        return "significant"
    return "notable" if size >= threshold.notable / threshold.significant else "noise"
