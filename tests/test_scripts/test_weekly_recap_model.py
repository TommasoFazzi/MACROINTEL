"""Weekly and recap reports are written by T1, and record the model that actually answered."""

import sys
from datetime import date
from unittest.mock import MagicMock

import pytest

from scripts import generate_recap_report, generate_weekly_report

REPORT = {"id": 1, "report_date": date(2026, 12, 27), "status": "approved", "metadata": {"reports_count": 7}}
META = {
    "date_range": {"start": "2026-12-21", "end": "2026-12-27"}, "reports_count": 1, "total_articles_analyzed": 9,
    "unique_sources_count": 1, "unique_sources": {"x"}, "weekly_reports_count": 1,
    "total_daily_reports_covered": 7, "weekly_reports_covered": [],
}


@pytest.mark.parametrize("module, fetch, aggregate, prompt, argv", [
    (generate_weekly_report, "get_weekly_reports_from_db", "aggregate_metadata", "generate_weekly_prompt", ["--no-rag"]),
    (generate_recap_report, "get_weekly_reports", "aggregate_recap_metadata", "generate_recap_prompt",
     ["--start", "2026-11-29", "--end", "2026-12-27"]),
])
def test_t1_writes_the_report(monkeypatch, tmp_path, module, fetch, aggregate, prompt, argv):
    db, generator = MagicMock(), MagicMock()
    generator._reasoning_model.generate_content_raw.return_value = "Report body"
    generator._reasoning_model.model_name = "fallback-model"
    generator._generate_report_title.return_value = "Title"
    monkeypatch.setattr(module, "DatabaseManager", lambda: db)
    monkeypatch.setattr(module, "ReportGenerator", lambda **_: generator)
    monkeypatch.setattr(module, fetch, lambda *a, **k: [REPORT])
    monkeypatch.setattr(module, aggregate, lambda *a, **k: META)
    monkeypatch.setattr(module, prompt, lambda *a, **k: "prompt")
    monkeypatch.setattr(sys, "argv", ["x", *argv, "--output-dir", str(tmp_path)])

    assert not module.main()

    saved = db.save_report.call_args.args[0]
    assert saved["report_text"] == "Report body" and saved["metadata"]["model_used"] == "fallback-model"
    assert "**Model**: fallback-model" in next(tmp_path.glob("*.md")).read_text()
    generator.model.generate_content.assert_not_called()
