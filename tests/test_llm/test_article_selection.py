"""Rule-based article selection: areas in turn, publisher cap, event coverage."""
from dataclasses import replace

import numpy as np
import pytest

from src.llm.article_selection import (
    Publisher, balanced_areas, compare_selections, live_filter_areas, load_focus_areas,
    load_selection_config, select_articles,
)

pytestmark = pytest.mark.unit

AREAS = {"russia": [1, 0, 0, 0], "latin_america": [0, 1, 0, 0], "africa": [0, 0, 1, 0]}
KOMMERSANT = Publisher("Kommersant", 3.5)
PUBLISHERS = {f"Kommersant - {f}": KOMMERSANT for f in ("World", "Politics", "Economics")}
CONFIG = replace(load_selection_config(), writer_articles=10, max_articles=20)


def _article(id_, source, vector, text_length=1000):
    # The last axis carries what is private to the article, so articles are not "same event"
    return {"id": id_, "source": source, "title": f"t{id_}", "full_text": "x" * text_length,
            "full_text_embedding": np.array(vector, dtype=float)}


def _spread(id_, source, area, size=60):
    """An article close to one area and far from every other article."""
    v = np.zeros(3 + size)
    v[area], v[3 + id_] = 0.5, 0.85
    return _article(id_, source, v)


def _areas(size=60):
    return {k: v[:3] + [0] * size for k, v in AREAS.items()}


def _ids(selection):
    return [a["id"] for a in selection.articles]


def test_three_feeds_of_one_publisher_share_one_cap():
    feeds = list(PUBLISHERS)
    articles = [_spread(i, feeds[i % 3], 0) for i in range(30)]
    articles += [_spread(30 + i, f"Other {i}", 0) for i in range(12)]

    chosen = select_articles(articles, _areas(), PUBLISHERS, CONFIG)

    read = chosen.articles[:10]
    assert sum(a["source"].startswith("Kommersant") for a in read) == 2
    assert not chosen.cap_relaxed


def test_quiet_area_is_not_pushed_out_by_a_busy_one():
    articles = [_spread(i, f"S{i}", 0) for i in range(40)] + [_spread(40, "S40", 1)]
    assert 40 in _ids(select_articles(articles, _areas(), {}, CONFIG))[:2]


def test_area_without_relevant_articles_gets_nothing():
    weak = _article(1, "B", [0.0] * 2 + [0.1] + [0.0] * 59 + [0.99])
    chosen = select_articles([_spread(0, "A", 0), weak], _areas(), {}, CONFIG)
    assert _ids(chosen) == [0]


def test_event_covered_by_other_publishers_ranks_first():
    v = np.zeros(63); v[0], v[3] = 0.5, 0.85
    covered = [_article(i, f"S{i}", v) for i in range(1, 5)]
    chosen = select_articles([_spread(50, "Alone", 0)] + covered, _areas(), {}, CONFIG)
    assert _ids(chosen)[-1] == 50
    assert chosen.coverage_of[1] == 3 and chosen.coverage_of[50] == 0


def test_cap_is_relaxed_when_only_one_publisher_wrote():
    chosen = select_articles([_spread(i, "Only", 0) for i in range(5)], _areas(), {}, CONFIG)
    assert len(chosen.articles) == 5 and chosen.cap_relaxed


def test_no_articles_with_embedding():
    article = {**_spread(1, "A", 0), "full_text_embedding": None}
    assert select_articles([article], _areas(), {}, CONFIG).articles == []


def test_committed_config_keeps_the_live_filter_unchanged():
    areas = load_focus_areas()
    assert len(live_filter_areas(areas)) == 5
    assert live_filter_areas(areas)[0].startswith("cybersecurity threats, state-sponsored")
    assert {"middle_east", "africa", "latin_america"} <= balanced_areas(areas).keys()


def test_missing_or_empty_focus_areas_is_an_error(tmp_path):
    with pytest.raises(FileNotFoundError):
        load_focus_areas(tmp_path / "none.yaml")
    empty = tmp_path / "empty.yaml"
    empty.write_text("areas: []")
    with pytest.raises(ValueError, match="empty.yaml"):
        load_focus_areas(empty)


def test_comparison_has_no_article_text():
    articles = [{**_spread(i, "A|B", 0), "full_text": "SECRET BODY"} for i in range(3)]
    chosen = select_articles(articles, _areas(), {}, CONFIG)
    table = compare_selections(articles, chosen, {}, 10)
    assert "SECRET" not in table and "A/B 100%" in table


def test_after_the_reserve_a_major_event_takes_the_best_places():
    event = np.zeros(63); event[1], event[3] = 0.5, 0.85
    articles = [_article(i, f"E{i}", event) for i in range(1, 7)]
    articles += [_spread(10 + i, f"R{i}", 0) for i in range(6)]
    chosen = select_articles(articles, _areas(), {}, CONFIG).articles[:8]
    assert sum(chosen[i]["id"] < 10 for i in range(8)) == 6
