"""The Romania vertical is switched off from one place: config/verticals.yaml."""
import re
from pathlib import Path

import pytest

from src.utils import verticals

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def config(tmp_path, monkeypatch):
    def write(text):
        path = tmp_path / "verticals.yaml"
        path.write_text(text)
        monkeypatch.setattr(verticals, "CONFIG_PATH", path)
        verticals.is_vertical_enabled.cache_clear()
    yield write
    verticals.is_vertical_enabled.cache_clear()


@pytest.mark.parametrize("text,expected", [
    ("verticals:\n  x:\n    enabled: false\n", False),
    ("verticals:\n  x:\n    enabled: true\n", True),
    ("verticals:\n  x:\n    country_code: RO\n", True),
    ("verticals:\n  y:\n    enabled: true\n", False),
])
def test_is_vertical_enabled(config, text, expected):
    config(text)
    assert verticals.is_vertical_enabled("x") is expected


def test_disabled_vertical_feeds_are_skipped_and_regional_think_tanks_stay():
    from src.ingestion.feed_parser import FeedParser
    names = {f["name"] for f in FeedParser(str(ROOT / "config/feeds.yaml")).feeds_config}
    assert {"CEPA", "OSW"} <= names
    assert ("INSSE" in names) is verticals.is_vertical_enabled("romania")


def test_frontend_flag_matches_backend_switch():
    text = (ROOT / "web-platform/lib/features.ts").read_text()
    flag = re.search(r"ROMANIA_ENABLED: boolean = (true|false)", text).group(1)
    assert (flag == "true") is verticals.is_vertical_enabled("romania")
