"""process_daily_batch(as_of=...): replaying an outage day must use that day's clock."""

from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import numpy as np
import pytest

from src.nlp import narrative_processor as np_mod
from src.nlp.narrative_processor import NarrativeProcessor

AS_OF = datetime(2026, 12, 5, 8, tzinfo=timezone.utc)
VECTOR = np.ones(4) / 2


def _processor() -> NarrativeProcessor:
    return NarrativeProcessor(db_manager=MagicMock(), skip_llm=True)


@pytest.mark.unit
def test_sql_is_untouched_without_as_of():
    assert _processor()._clock_sql(np_mod.DECAY_RULE_1_SQL) is np_mod.DECAY_RULE_1_SQL


@pytest.mark.unit
@pytest.mark.parametrize("sql", [
    np_mod.DECAY_RULE_1_SQL, np_mod.DECAY_RULE_3_SQL, np_mod.DECAY_RULE_4_SQL,
    np_mod.DECAY_RULE_5_SQL, np_mod.ORPHAN_EXPIRY_SQL,
])
def test_lifecycle_sql_uses_the_replayed_day(sql):
    proc = _processor()
    proc._as_of = AS_OF
    pinned = proc._clock_sql(sql)
    assert "NOW()" not in pinned
    assert "TIMESTAMPTZ '2026-12-05T08:00:00+00:00'" in pinned


@pytest.mark.unit
def test_storyline_from_before_the_outage_matches_only_with_the_replay_clock():
    """The regression this exists for: 0.05/day pushes a 20-day-old storyline below threshold."""
    proc = _processor()
    storyline = {
        'storyline_id': 1, 'title': 's', 'current_embedding': VECTOR, 'key_entities': set(),
        'last_update': datetime(2026, 12, 4, 7, 20),
    }
    event = {'embedding': VECTOR, 'entities': [], 'representative_title': 'e'}

    proc._as_of = AS_OF
    assert proc._find_best_match(event, [storyline])['storyline_id'] == 1

    proc._as_of = AS_OF + timedelta(days=20)
    assert proc._find_best_match(event, [storyline]) is None


@pytest.mark.unit
def test_naive_as_of_is_rejected():
    with pytest.raises(ValueError):
        _processor().process_daily_batch(as_of=datetime(2026, 12, 5))
