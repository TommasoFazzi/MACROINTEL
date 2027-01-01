"""Country profiles loader: latest figure of every economy, with its own year."""
from unittest.mock import MagicMock, patch

import pytest

from scripts import load_world_bank as wb


def row(iso3, year, value):
    return {"countryiso3code": iso3, "date": str(year), "value": value}


def test_latest_figure_keeps_its_own_year_in_any_order():
    rows = [row("ITA", 2023, 1.0), row("ITA", 2025, None), row("ITA", 2024, 2.0), row("USA", 2021, 0)]
    assert wb.latest_figures(rows) == {"ITA": (2.0, 2024), "USA": (0, 2021)}


def test_every_page_is_read():
    """The old loader read only the first page: countries after the letter G had no figures."""
    pages = {1: [row("ARG", 2024, 1.0)], 2: [row("ITA", 2024, 2.0)], 3: [row("USA", 2025, 3.0)]}
    with patch.object(wb, "fetch_wb_page", side_effect=lambda code, page, last: (list(pages[page]), 3)):
        assert set(wb.fetch_wb_indicator("X", 2026)) == {"ARG", "ITA", "USA"}


@pytest.mark.parametrize("figures", [{"ITA": (1.0, 2024)}, {}])
def test_incomplete_download_saves_nothing(figures):
    with patch.object(wb, "fetch_country_metadata", return_value=[{"iso3": "ITA", "name": "Italy"}]), \
         patch.object(wb, "fetch_wb_indicator", return_value=figures), patch.object(wb, "imf_debt", return_value={}), \
         patch.object(wb.time, "sleep"), patch.object(wb, "DatabaseManager") as db:
        assert wb.main([]) == 1
    db.assert_not_called()


def test_failed_indicator_stops_the_run():
    with patch.object(wb, "fetch_country_metadata", return_value=[{"iso3": "ITA", "name": "Italy"}]), \
         patch.object(wb, "fetch_wb_indicator", side_effect=RuntimeError("down")), \
         patch.object(wb, "DatabaseManager") as db:
        with pytest.raises(RuntimeError):
            wb.main([])
    db.assert_not_called()


def test_database_error_is_not_reported_as_success():
    """One bad value used to cancel the whole save while the script said "loaded successfully"."""
    db = MagicMock()
    conn = db.return_value.get_connection.return_value.__enter__.return_value
    conn.cursor.return_value.__enter__.return_value.executemany.side_effect = ValueError("numeric field overflow")
    db.return_value.get_connection.return_value.__exit__.return_value = False
    conn.cursor.return_value.__exit__.return_value = False
    with patch.object(wb, "fetch_country_metadata", return_value=[{"iso3": "ITA", "name": "Italy"}]), \
         patch.object(wb, "fetch_wb_indicator", return_value={"ITA": (1.0, 2024)}), patch.object(wb.time, "sleep"), \
         patch.object(wb, "MIN_COUNTRIES_WITH_GDP", 1), patch.object(wb, "imf_debt", return_value={}), \
         patch.object(wb, "DatabaseManager", db):
        with pytest.raises(ValueError):
            wb.main([])
    conn.commit.assert_not_called()


def test_debt_is_the_imf_figure_of_the_year_before_the_edition():
    """Later years are forecasts, zero debt is a value, figures older than 10 years are left out."""
    values = {"ITA": {"2024": 134.7, "2025": 137.1, "2026": 137.9}, "XXA": {"2026": 10.0}, "XXB": {"2025": 0},
              "ERI": {"2018": 267.1, "2019": 260.4}, "SYR": {"2010": 30}}
    with patch.object(wb.load_imf_weo, "fetch_edition", return_value="2026-10"), \
         patch.object(wb.load_imf_weo, "fetch_weo_indicator", return_value=values):
        assert wb.imf_debt() == {"ITA": (137.1, 2025), "XXB": (0, 2025), "ERI": (260.4, 2019)}
