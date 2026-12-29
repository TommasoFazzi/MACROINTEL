"""Report list: public through the web proxy, so it must not name the reviewer."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from datetime import date, datetime
from unittest.mock import MagicMock

import pytest

from src.api.routers import reports as reports_mod

COLUMNS_ROW = (
    7, date(2026, 12, 26), "daily", "approved", "Title", "ENERGY", 116,
    datetime(2026, 12, 26, 8), datetime(2026, 12, 26, 9), "First meaningful line of the briefing.",
)


@pytest.mark.unit
def test_list_leaves_out_the_reviewer(monkeypatch):
    cursor = MagicMock()
    cursor.__enter__.return_value = cursor
    cursor.fetchone.return_value = (1,)
    cursor.fetchall.return_value = [COLUMNS_ROW]
    connection = MagicMock()
    connection.cursor.return_value = cursor

    class _DB:
        @contextmanager
        def get_connection(self):
            yield connection

    monkeypatch.setattr(reports_mod, "get_db", _DB)
    data = asyncio.run(
        reports_mod.list_reports(
            page=1, per_page=20, status=None, report_type=None, date_from=None, date_to=None, api_key="test"
        )
    )["data"]

    item = data["reports"][0]
    assert "reviewer" not in item
    assert item["article_count"] == 116
    assert item["executive_summary"].startswith("First meaningful line")
    assert all("human_reviewer" not in call.args[0] for call in cursor.execute.call_args_list)
