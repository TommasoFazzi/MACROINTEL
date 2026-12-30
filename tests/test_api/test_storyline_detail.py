"""Storyline list and detail: the theme and the article links reach the client."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from datetime import datetime

import pytest

from src.api.routers import stories as stories_mod

BASE_ROW = (
    7, "Title", "- point", "active", "geopolitics", 12, 0.9, ["Entity"],
    datetime(2026, 12, 1), datetime(2026, 12, 26), 25, 3, "Some theme",
)


class _Cursor:
    """Answers each query by the table it reads."""

    def execute(self, sql, params=None):
        if "COUNT(*)" in sql:
            self._rows = [(1,)]
        elif "FROM article_storylines" in sql:
            assert "a.link" in sql
            self._rows = [(1, "Article", "Source", datetime(2026, 12, 26), ["b"], "https://example.org/a")]
        elif "FROM storyline_edges" in sql:
            self._rows = []
        else:
            assert "community_id, community_name" in sql
            self._rows = [BASE_ROW]

    def fetchone(self):
        return self._rows[0]

    def fetchall(self):
        return self._rows

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Connection:
    def cursor(self):
        return _Cursor()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _DB:
    @contextmanager
    def get_connection(self):
        yield _Connection()


@pytest.fixture(autouse=True)
def _fake_db(monkeypatch):
    monkeypatch.setattr(stories_mod, "get_db", _DB)


@pytest.mark.unit
def test_detail_carries_theme_and_article_link():
    data = asyncio.run(stories_mod.get_storyline_detail(7, api_key="test"))["data"]
    assert data["storyline"]["community_id"] == 3
    assert data["storyline"]["community_name"] == "Some theme"
    assert data["recent_articles"][0]["link"] == "https://example.org/a"
    assert data["recent_articles"][0]["bullet_points"] == ["b"]


@pytest.mark.unit
def test_list_carries_theme():
    data = asyncio.run(
        stories_mod.list_storylines(page=1, per_page=20, status=None, api_key="test")
    )["data"]
    assert data["storylines"][0]["community_id"] == 3
    assert data["storylines"][0]["community_name"] == "Some theme"
