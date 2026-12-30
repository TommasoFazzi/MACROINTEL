"""Top movers must be measured against the prior close, not against the same session."""
import pytest

from src.knowledge.ontology_manager import OntologyManager


def _ind(key, value, previous, category="COMMODITIES"):
    return {"indicator_key": key, "value": value, "previous_value": previous, "category": category}


@pytest.mark.unit
def test_same_session_in_both_lists_still_ranks_real_moves():
    session = [_ind("GOLD", 100.0, 99.9), _ind("WTI_OIL", 78.0, 81.0)]

    movers = OntologyManager().screen_anomalies(session, session, top_n=2)

    assert [m["key"] for m in movers] == ["WTI_OIL", "GOLD"]
    assert movers[0]["delta_pct"] == pytest.approx(-3.7, abs=0.01)


@pytest.mark.unit
def test_previous_day_list_is_used_when_stored_value_is_missing():
    movers = OntologyManager().screen_anomalies(
        [_ind("GOLD", 110.0, None)], [_ind("GOLD", 100.0, None)]
    )

    assert movers[0]["delta_pct"] == pytest.approx(10.0)
