"""New storyline assembly (src/nlp/storyline_assembly.py): one test per rule that differs from the live method."""

from datetime import datetime, timedelta, timezone

import numpy as np

from src.nlp import storyline_assembly as sa

DAY = datetime(2026, 11, 1, 7, 30, tzinfo=timezone.utc)
DIM = 40


def _vector(affair: int, noise: int, closeness: float = 0.75) -> np.ndarray:
    """Two articles of one affair have cosine `closeness`; different affairs have 0."""
    v = np.zeros(DIM)
    v[affair], v[10 + noise] = np.sqrt(closeness), np.sqrt(1 - closeness)
    return v


def _article(aid: int, affair: int, closeness: float = 0.75) -> sa.Article:
    return sa.Article(aid, f"Iran talks {aid}", _vector(affair, aid % 30, closeness))


def _run(state, day, *articles):
    return sa.run(state, articles, DAY + timedelta(days=day))


def test_combine_is_the_mean_of_the_two_cosines():
    a = sa.combine(np.array([2.0, 0]), np.array([1.0, 0]))
    b = sa.combine(np.array([5.0, 0]), np.array([0, 3.0]))
    assert np.isclose(a @ b, 0.5) and np.isclose(a @ a, 1)


def test_groups_new_articles_and_joins_later_ones():
    state = sa.State()
    first = _run(state, 0, _article(1, 0), _article(2, 0), _article(3, 1))
    assert first.links == {1: 1, 2: 1} and first.created == 1
    assert [a.id for e in state.waiting for a in e.articles] == [3]
    second = _run(state, 1, _article(4, 0))
    assert second.links == {4: 1} and second.joined == 1
    assert state.storylines[1].article_count == 3 and state.storylines[1].status == "active"


def test_waiting_articles_of_different_days_form_a_storyline():
    state = sa.State()
    assert not _run(state, 0, _article(1, 0)).links
    assert _run(state, 3, _article(2, 0)).links == {1: 1, 2: 1}
    assert state.waiting == []


def test_waiting_articles_expire():
    state = sa.State()
    _run(state, 0, _article(1, 0))
    result = _run(state, sa.WAITING_DAYS + 1, _article(2, 0))
    assert result.expired == 1 and not result.links


def test_silence_costs_at_most_the_cap():
    state = sa.State()
    _run(state, 0, _article(1, 0), _article(2, 0), _article(3, 0))
    assert _run(state, 12, _article(4, 0)).links == {4: 1}      # 0.75 - 0.10; an uncapped 0.60 would lose it


def test_a_storyline_with_two_affairs_attracts_neither():
    mixed = sa.Storyline(1, "Iran", "active", 1.0, 4, DAY, DAY, [_vector(0, 1), _vector(0, 2), _vector(1, 3), _vector(1, 4)])
    state = sa.State({1: mixed}, next_id=2)
    centroid = np.mean(mixed.recent, axis=0)
    article = _article(5, 0, 0.99)
    assert article.vector @ centroid / np.linalg.norm(centroid) > 0.62      # a centroid would take it
    assert not _run(state, 0, article).links


def test_only_the_most_recent_members_are_kept():
    state = sa.State()
    _run(state, 0, *[_article(i, 0) for i in range(1, 15)])
    assert len(state.storylines[1].recent) == sa.RECENT_MEMBERS


def test_lifecycle_and_empty_run():
    state = sa.State()
    _run(state, 0, _article(1, 0), _article(2, 0))
    assert sa.run(state, [], DAY + timedelta(days=9)) == sa.RunResult()
    assert state.storylines[1].status == "emerging"
    _run(state, 6, _article(3, 1))
    assert state.storylines[1].status == "archived"     # two articles, five days
