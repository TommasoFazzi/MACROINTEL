"""Conflict events loader: finds new versions by itself, removes withdrawn events, hides no error."""
from datetime import date
from unittest.mock import MagicMock, patch

import pytest

from scripts import load_ucdp as ucdp


def versions(available, today=date(2027, 1, 3)):
    with patch.object(ucdp, "published", side_effect=lambda v: v in available):
        return ucdp.candidate_versions(today)


def test_longest_cumulative_version_then_the_months_after_it():
    monthly = [f"26.0.{m}" for m in range(1, 12)]
    assert versions({"26.01.26.06", "26.01.26.09", *monthly}) == ["26.01.26.09", "26.0.10", "26.0.11"]


def test_the_new_year_is_added_to_the_old_one():
    available = {"26.01.26.12", "27.0.1", "27.0.2"}
    assert versions(available, date(2027, 3, 25)) == ["26.01.26.12", "27.0.1", "27.0.2"]


def raw(id_, day="2026-10-01"):
    return {"id": id_, "date_start": f"{day}T00:00:00", "type_of_violence": 1, "side_a": "A", "side_b": "B"}


def test_all_pages_are_read_and_a_missing_event_is_an_error():
    def pages(total):
        return [{"Result": [raw(1), raw(2)], "NextPageUrl": "next", "TotalCount": total},
                {"Result": [raw(3)], "NextPageUrl": "", "TotalCount": total}]
    with patch.object(ucdp.time, "sleep"):
        with patch.object(ucdp, "_get", side_effect=pages(3)):
            rows = [r for page in ucdp.fetch_pages("26.0.10") for r in page]
        assert [r["data_source_id"] for r in rows] == ["1", "2", "3"]
        assert {r["source"] for r in rows} == {"UCDP_GED_CANDIDATE"}
        with patch.object(ucdp, "_get", side_effect=pages(4)), pytest.raises(ValueError, match="3 events of 4"):
            list(ucdp.fetch_pages("26.0.10"))
        with patch.object(ucdp, "_get", side_effect=pages(3)):
            assert next(ucdp.fetch_pages("26.1"))[0]["source"] == "UCDP_GED"


def test_withdrawn_events_are_removed_only_when_no_version_is_missing():
    cur = MagicMock(rowcount=330)
    cur.fetchone.return_value = (date(2026, 11, 30),)
    events = [ucdp.transform_event(raw(1, "2026-11-30"), ucdp.SOURCE_CANDIDATE)]
    assert ucdp.remove_withdrawn(cur, events) == 330
    assert cur.execute.call_args.args[1] == ("UCDP_GED_CANDIDATE", ["1"])      # verified events are never touched

    older = [ucdp.transform_event(raw(1, "2026-10-31"), ucdp.SOURCE_CANDIDATE)]
    with pytest.raises(ValueError, match="nothing saved"):
        ucdp.remove_withdrawn(cur, older)


def test_a_bad_row_stops_the_load():
    """One bad row used to cancel its page of 1,000 events while the script reported success."""
    db = MagicMock()
    connection = db.return_value.get_connection.return_value
    connection.__exit__.return_value = False
    with patch.object(ucdp, "fetch_pages", return_value=iter([[{}]])), patch.object(ucdp, "DatabaseManager", db), \
         patch.object(ucdp, "execute_values", side_effect=ValueError("bad row")), pytest.raises(ValueError):
        ucdp.main(["--version", "26.1"])
    connection.__enter__.return_value.commit.assert_not_called()


def test_no_version_found_is_a_failure():
    with patch.object(ucdp, "candidate_versions", return_value=[]), patch.object(ucdp, "DatabaseManager") as db:
        assert ucdp.main([]) == 1
    db.assert_not_called()
