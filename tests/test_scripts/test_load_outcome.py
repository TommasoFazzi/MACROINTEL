"""load_to_database.py: exit code and which links count as done."""
from unittest.mock import MagicMock

import pytest

from scripts import load_to_database as load
from scripts.pipeline_manifest import create_manifest, write_step


@pytest.mark.parametrize("stats,code", [
    ({"saved": 300, "skipped": 5, "failed": 0}, 0),
    ({"saved": 300, "skipped": 5, "failed": 1}, 0),   # one bad article is not an incident
    ({"saved": 200, "skipped": 0, "failed": 100}, load.EXIT_DEGRADED),
    ({"saved": 0, "skipped": 0, "failed": 300}, 1),
    ({"saved": 0, "skipped": 0, "failed": 0}, 0),
])
def test_exit_code(stats, code):
    assert load.load_exit_code(stats) == code


def test_links_recorded_after_load_except_failed_ones(tmp_path, monkeypatch):
    monkeypatch.setattr("scripts.pipeline_manifest.MANIFESTS_DIR", tmp_path)
    monkeypatch.setenv("PIPELINE_MANIFEST_PATH", str(create_manifest("t")))
    links = [{"link": "https://a", "source": "S"}, {"link": "https://b", "source": "S"}]
    write_step("ingestion", {"output_file": "x", "links_to_record": links})
    db = MagicMock()
    load.record_attempted_links(db, ["https://b"])
    db.record_seen_links.assert_called_once_with([links[0]])


def test_no_manifest_records_nothing(monkeypatch):
    monkeypatch.delenv("PIPELINE_MANIFEST_PATH", raising=False)
    db = MagicMock()
    load.record_attempted_links(db, [])
    db.record_seen_links.assert_called_once_with([])
