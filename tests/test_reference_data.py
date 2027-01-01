"""IMF loader and atlas_pipeline, the monthly refresh of country data."""
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
import yaml

from scripts import atlas_pipeline as atlas
from scripts import load_imf_weo as imf


def indicators(source):
    response = MagicMock()
    response.json.return_value = {"indicators": {"NGDP_RPCH": {"source": source}}}
    return patch.object(imf.requests, "get", return_value=response)


def test_edition_comes_from_the_imf_and_sorts_by_date():
    with indicators("World Economic Outlook (October 2026)"):
        assert imf.fetch_edition() == "2026-10"
    with indicators("World Economic Outlook (April 2027)"):
        assert imf.fetch_edition() == "2027-04" > "2026-10"
    with indicators("World Economic Outlook"), pytest.raises(ValueError):
        imf.fetch_edition()


def test_zero_is_kept_and_groups_of_countries_are_left_out():
    """China's 2025 inflation is 0: the old loader dropped it as missing."""
    data = {"CHN": {"2025": 0, "2026": 1, "2019": 2.9, "2032": 2, "2024": None}, "WEOWORLD": {"2025": 3}}
    rows = imf.forecast_rows("PCPIPCH", data, "2026-10")
    assert [(r[0], r[3], r[4], r[6]) for r in rows] == [("CHN", 2025, 0.0, "2026-10"), ("CHN", 2026, 1.0, "2026-10")]


def test_imf_codes_become_the_codes_of_country_profiles():
    response = MagicMock()
    response.json.return_value = {"values": {"PCPIPCH": {"UVK": {"2025": 1}, "WBG": {"2025": 2}, "ITA": {"2025": 3}}}}
    with patch.object(imf.requests, "get", return_value=response):
        assert set(imf.fetch_weo_indicator("PCPIPCH")) == {"XKX", "PSE", "ITA"}


def test_an_indicator_without_values_saves_nothing():
    with patch.object(imf, "fetch_edition", return_value="2026-10"), patch.object(imf.time, "sleep"), \
         patch.object(imf, "fetch_weo_indicator", side_effect=[{"ITA": {"2025": 0.5}}, {}]), \
         patch.object(imf, "DatabaseManager") as db:
        assert imf.main([]) == 1
    db.assert_not_called()


def run_atlas(argv, rows=217, exit_code=0):
    loader = MagicMock()
    loader.main.return_value = exit_code
    with patch.object(atlas, "DatabaseManager"), patch.object(atlas, "_table_count", return_value=rows), \
         patch("importlib.import_module", return_value=loader):
        return atlas.main(argv), loader.main


def test_country_data_is_refreshed_even_when_the_table_is_full():
    """It used to be skipped as soon as the table had rows, and --force stopped on the loader's own arguments."""
    for argv in (["--only", "world_bank,imf"], ["--only", "world_bank,imf", "--force"]):
        code, loader = run_atlas(argv)
        assert code == 0
        assert [c.args for c in loader.call_args_list] == [([],), ([],)]


def test_atlas_fails_on_a_failed_loader_and_on_an_unknown_task():
    assert run_atlas(["--only", "imf"], exit_code=1)[0] == 1
    assert run_atlas(["--only", "world_bank,weo"])[0] == 1


def test_the_monthly_workflow_refreshes_every_source():
    text = Path(".github/workflows/reference_data.yml").read_text()
    assert yaml.safe_load(text)
    assert "atlas_pipeline.py --dynamic-only" in text and "UCDP_API_TOKEN: ${{ secrets.UCDP_API_TOKEN }}" in text
    code, loader = run_atlas(["--dynamic-only"])
    assert code == 0 and loader.call_count == len(atlas.DYNAMIC_TASKS) == 4


def test_one_failed_source_does_not_stop_the_others():
    code, loader = run_atlas(["--dynamic-only"], exit_code=1)
    assert code == 1 and loader.call_count == 4
