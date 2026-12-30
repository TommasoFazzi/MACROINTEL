"""Prompt wording the site depends on, and the sentence the daily headline is built from."""

import json
from datetime import date
from unittest.mock import MagicMock

import pytest

from scripts import compute_communities, theme_clustering
from scripts.generate_recap_report import generate_recap_prompt
from scripts.generate_weekly_report import generate_weekly_prompt
from src.llm.report_generator import _lead_sentence, _split_mixed_markers
from src.macro.strategic_intelligence_prompt import PLAIN_STYLE_RULE, build_output_instructions
from src.nlp.bullet_generator import BULLET_GENERATION_PROMPT

REPORT = {"report_date": date(2026, 12, 26), "status": "approved", "draft_content": "Body", "metadata": {}}
META = {
    "date_range": {"start": "2026-12-25", "end": "2026-12-27"}, "reports_count": 1, "total_articles_analyzed": 9,
    "unique_sources_count": 1, "weekly_reports_count": 1, "total_daily_reports_covered": 7,
}


@pytest.mark.parametrize("summary, expected", [
    ("The U.S. struck sites in Cuba [Article 2] [Article 25]. Markets rose 3%. More.", "The U.S. struck sites in Cuba."),
    ("**Iran** mined the strait.\nSecond line.", "Iran mined the strait."),
    ("One sentence without an end", "One sentence without an end"),
])
def test_lead_sentence(summary, expected):
    assert _lead_sentence(f"# Header\n| a | b |\n---\n## Executive Summary\n\n{summary}\n\n## Key Developments") == expected


def test_lead_sentence_without_summary():
    assert _lead_sentence("# Header\ntext") == "" == _lead_sentence("")


@pytest.mark.parametrize("text, expected", [
    ("a [Article 5, Storyline 4].", "a [Article 5] [Storyline 4]."),
    ("[Article 5, 6, Storyline 4, Article 9]", "[Article 5, 6] [Storyline 4] [Article 9]"),
    ("[Article 5, 6] [Storyline 4] [US, Article 5]", "[Article 5, 6] [Storyline 4] [US, Article 5]"),
])
def test_mixed_markers_are_split(text, expected):
    assert _split_mixed_markers(text) == expected


def test_daily_instructions_keep_what_the_page_reads():
    text = build_output_instructions("2026-12-30")
    assert "**[STORYLINE TITLE]** | Momentum:" in text and '"Macro connection:"' in text
    assert PLAIN_STYLE_RULE in text and "never [Article 5, Storyline 4]" in text


@pytest.mark.parametrize("build, marker", [(generate_weekly_prompt, "Briefing"), (generate_recap_prompt, "Weekly")])
def test_period_reports_cite_dated_briefings(build, marker):
    prompt = build([REPORT], META)
    assert f"[{marker} YYYY-MM-DD]" in prompt and f"[{marker} 2026-12-26]" in prompt
    assert PLAIN_STYLE_RULE in prompt


def test_theme_names_keep_apostrophes_and_see_used_names(monkeypatch):
    conn, model = MagicMock(), MagicMock()
    conn.cursor.return_value.__enter__.return_value.fetchall.return_value = [("Headline",)]
    model.generate.return_value = '"Russia\'s economy"\n'
    monkeypatch.setattr(compute_communities, "GEMINI_AVAILABLE", True)
    monkeypatch.setattr(compute_communities, "_llm_model", model, raising=False)
    assert compute_communities._name_community(1, [1, 2], conn, ("Energy markets",)) == "Russia's economy"
    assert "already used: Energy markets." in model.generate.call_args.args[0]


def test_each_theme_is_told_the_names_before_it(monkeypatch):
    seen = []
    monkeypatch.setattr(theme_clustering, "_name_community", lambda pid, ids, conn, used: seen.append(used) or f"T{pid}")
    monkeypatch.setattr(theme_clustering.time, "sleep", lambda _: None)
    assert theme_clustering.name_themes(MagicMock(), {1: [1, 2], 2: [3, 4]}) == 2
    assert seen == [(), ("T1",)]


def test_bullet_prompt_formats():
    prompt = BULLET_GENERATION_PROMPT.format(title="T", snippet=json.dumps({"a": 1}))
    assert "in English" in prompt and prompt.endswith('{"a": 1}')
