"""Storyline updates and briefing sources: the two reads behind the public front page."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from datetime import date, datetime
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from src.api.routers import reports as reports_mod
from src.api.routers import stories as stories_mod

DAY = date(2026, 12, 27)


def _db(cursor):
    cursor.__enter__.return_value = cursor
    connection = MagicMock()
    connection.cursor.return_value = cursor

    class _DB:
        @contextmanager
        def get_connection(self):
            yield connection

    return _DB


def _updates(monkeypatch, rows):
    cursor = MagicMock()
    cursor.fetchall.return_value = rows
    monkeypatch.setattr(stories_mod, "get_db", _db(cursor))
    return asyncio.run(stories_mod.get_storyline_updates(api_key="test"))["data"]


@pytest.mark.unit
def test_updates_count_shared_articles_once(monkeypatch):
    data = _updates(monkeypatch, [(9, DAY, [1, 2, 3], True), (4, DAY, [3], False)])
    assert data["day"] == "2026-12-27"
    assert data["total_articles"] == 3
    assert data["storylines"][0] == {
        "storyline_id": 9, "new_articles": 3, "is_new": True, "article_ids": [1, 2, 3],
    }
    assert data["storylines"][1]["is_new"] is False


@pytest.mark.unit
def test_updates_with_no_links(monkeypatch):
    assert _updates(monkeypatch, []) == {"day": None, "total_articles": 0, "storylines": []}


@pytest.mark.unit
def test_updates_hide_database_errors(monkeypatch):
    cursor = MagicMock()
    cursor.execute.side_effect = RuntimeError("secret detail")
    monkeypatch.setattr(stories_mod, "get_db", _db(cursor))
    with pytest.raises(HTTPException) as error:
        asyncio.run(stories_mod.get_storyline_updates(api_key="test"))
    assert error.value.status_code == 500
    assert "secret" not in error.value.detail


@pytest.mark.unit
def test_updates_route_wins_over_the_id_route_and_needs_a_key():
    routes = {r.path: i for i, r in enumerate(stories_mod.router.routes)}
    assert routes["/api/v1/stories/updates"] < routes["/api/v1/stories/{storyline_id}"]
    route = stories_mod.router.routes[routes["/api/v1/stories/updates"]]
    assert stories_mod.verify_api_key in [d.call for d in route.dependant.dependencies]


def _report(monkeypatch, sources, articles):
    cursor = MagicMock()
    cursor.fetchone.return_value = (
        7, DAY, "daily", "approved", "model", "Text", None, {"title": "Title"}, sources, datetime(2026, 12, 27, 7),
    )
    cursor.fetchall.side_effect = [[], articles]
    monkeypatch.setattr(reports_mod, "get_db", _db(cursor))
    return asyncio.run(reports_mod.get_report(7, api_key="test"))["data"]["sources"]


@pytest.mark.unit
def test_report_sources_are_completed_from_the_archive(monkeypatch):
    kept, gone = _report(
        monkeypatch,
        {"recent_articles": [{"title": "Kept", "link": "https://a"}], "historical_context": [{"title": "Gone", "link": "https://b"}]},
        [("https://a", 42, "Outlet", datetime(2026, 12, 26, 9), '["point"]')],
    )
    assert (kept["article_id"], kept["source_name"], kept["bullet_points"]) == (42, "Outlet", ["point"])
    assert (gone["article_id"], gone["source_name"], gone["published_at"], gone["bullet_points"]) == (0, None, None, [])


@pytest.mark.unit
def test_report_without_sources(monkeypatch):
    assert _report(monkeypatch, None, []) == []
