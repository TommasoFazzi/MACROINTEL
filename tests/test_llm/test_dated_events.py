"""Events carry a date, and the writer knows what the last briefings already told readers."""

from datetime import date
from unittest.mock import MagicMock

from src.llm.citation_verifier import CitationVerifier, ExtractedClaim
from src.llm.report_generator import ReportGenerator, _key_developments
from src.macro.strategic_intelligence_prompt import build_strategic_intelligence_prompt

REPORT = """# Header
## Executive Summary
Summary.

## Key Developments
### GEOPOLITICS
The US struck Havana [Article 24, 25] [Storyline 3].

## Macro Dashboard
Table"""


def _prompt(briefings=None):
    return build_strategic_intelligence_prompt({}, "", "", [], "2026-12-30", [], earlier_briefings=briefings)[1]


def test_key_developments_without_foreign_markers():
    assert _key_developments(REPORT) == "### GEOPOLITICS\nThe US struck Havana."
    assert _key_developments("no sections") == "" == _key_developments(None)


def test_prompt_has_weekdays_and_earlier_briefings():
    text = _prompt([{"date": "2026-12-29", "title": "US Strikes Cuba", "developments": "The US struck Havana."}])
    assert "today first: Wednesday 30 December, Tuesday 29 December, Monday 28 December" in text
    assert "--- Briefing of 2026-12-29: US Strikes Cuba ---\nThe US struck Havana." in text
    assert text.index("=== EARLIER BRIEFINGS") < text.index("=== OUTPUT INSTRUCTIONS")


def test_prompt_without_earlier_briefings():
    assert "never a source) ===\nNone available." in _prompt()


def _generator(rows=None, error=None):
    gen = object.__new__(ReportGenerator)
    gen.db = MagicMock()
    cursor = gen.db.get_connection.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
    cursor.fetchall.return_value = rows
    cursor.execute.side_effect = error
    return gen, cursor


def test_fetches_the_days_before_the_report():
    gen, cursor = _generator([(date(2026, 12, 29), None, REPORT)])
    assert gen._fetch_earlier_briefings("2026-12-30") == [
        {"date": "2026-12-29", "title": "", "developments": "### GEOPOLITICS\nThe US struck Havana."}]
    sql, params = cursor.execute.call_args.args
    assert "report_date < %s" in sql and params == ("2026-12-30", 3)


def test_database_error_does_not_stop_the_report():
    assert _generator(error=RuntimeError("down"))[0]._fetch_earlier_briefings("2026-12-30") == []


def test_verifier_sees_the_dates_the_writer_saw():
    claim = ExtractedClaim.model_construct(claim="c", kind="event", article_refs=[1], storyline_refs=[2])
    evidence, *_ = CitationVerifier._evidence(
        claim,
        {1: {"source": "S", "title": "T", "excerpt": "E", "date": "2026-12-28 07:14:00+00:00"}},
        {2: {"title": "Cuba", "summary": "Sum", "recent_articles": [{"date": "2026-12-28", "title": "Strike"}]}},
    )
    assert "(S, published 2026-12-28)" in evidence and "2026-12-28: Strike" in evidence
