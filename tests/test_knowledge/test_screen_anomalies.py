"""Top movers are measured against the stored close of the session before."""
import pytest

from src.knowledge.ontology_manager import OntologyManager


def _ind(key, value, previous, category="COMMODITIES"):
    return {"indicator_key": key, "value": value, "previous_value": previous, "category": category}


@pytest.mark.unit
def test_moves_are_ranked_against_the_session_before():
    movers = OntologyManager().screen_anomalies([_ind("GOLD", 100.0, 99.9), _ind("WTI_OIL", 78.0, 81.0)], top_n=2)

    assert [m["key"] for m in movers] == ["WTI_OIL", "GOLD"]
    assert movers[0]["delta_pct"] == pytest.approx(-3.7, abs=0.01)


@pytest.mark.unit
def test_indicator_without_a_session_before_is_not_a_mover():
    assert OntologyManager().screen_anomalies([_ind("GOLD", 110.0, None)]) == []
