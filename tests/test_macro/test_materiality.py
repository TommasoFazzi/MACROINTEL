"""Rates, spreads, inflation and VIX are measured in points, the rest in percent."""
import pytest

from src.macro.match_convergences import match_convergences
from src.macro.materiality import materiality_level, move_size

pytestmark = pytest.mark.unit


@pytest.mark.parametrize("category, value, previous, expected", [
    ("RATES", 4.21, 4.20, "noise"),            # 1 basis point, +0.24%
    ("RATES", 4.30, 4.20, "significant"),      # 10 basis points
    ("RATES", 0.19, 0.25, "notable"),          # curve: 6 basis points, -24%
    ("CREDIT_RISK", 3.53, 3.55, "noise"),
    ("VOLATILITY", 16.5, 15.6, "noise"),       # 0.9 points, +5.8%
    ("VOLATILITY", 18.7, 15.6, "significant"),
    ("COMMODITIES", 82.0, 80.0, "significant"),
    ("COMMODITIES", 80.5, 80.0, "noise"),
    ("UNKNOWN", 101.0, 100.0, "notable"),
])
def test_level(category, value, previous, expected):
    assert materiality_level(category, value, previous) == expected


def test_size_is_comparable_across_categories():
    assert move_size("RATES", 4.30, 4.20) == pytest.approx(move_size("COMMODITIES", 102.0, 100.0))


def test_convergences_use_the_given_materiality():
    moves = {"VIX": 5.8, "US_HY_SPREAD": 1.0, "GOLD": 0.2, "USD_JPY": -0.1, "SP500": -0.2, "DOLLAR_INDEX": 0.1}
    quiet = match_convergences(moves, {k: "noise" for k in moves}, {})
    assert quiet and not any(m.active or m.triggers_aligned for m in quiet)
