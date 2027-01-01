"""Sanctions loader: only sanctions are kept, without personal data, all or nothing."""
import json
import re
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from scripts import load_opensanctions as os_

VIEW = Path("migrations/055_sanctions_status.sql").read_text()


def entity(id_, topics, schema="Person", **properties):
    return {"id": id_, "caption": id_, "schema": schema, "datasets": ["ext_gleif", "eu_fsf"],
            "first_seen": "2023-04-20T10:56:14", "last_seen": "2027-01-01T12:53:05",
            "properties": {"topics": topics, **properties}}


def test_politicians_and_company_registers_are_left_out():
    """About 96% of the file: Oracle used to present them as sanctioned."""
    assert os_.registry_row(entity("mayor", ["role.pep"])) is None
    assert os_.registry_row(entity("company", [], schema="Company")) is None
    assert os_.registry_row(entity("wallet", ["sanction"], schema="CryptoWallet")) is None
    assert os_.registry_row(entity("plane", ["sanction"], schema="Airplane")) is not None


def test_personal_data_is_not_stored_and_citizenship_gives_the_country():
    row = os_.registry_row(entity("x", ["sanction"], birthDate=["1960"], innCode=["1"], motherName=["y"],
                                  position=["Minister"], citizenship=["ru"], country=["cy"]))
    assert json.loads(row[6]) == {"topics": ["sanction"], "position": ["Minister"]}
    assert row[4] == ["CY", "RU"]
    assert row[5] == ["eu_fsf"]


def test_loader_and_view_agree():
    kept = re.search(r"\?\| ARRAY\[(.*?)\]", VIEW).group(1)
    assert set(re.findall(r"'(.*?)'", kept)) == os_.TOPICS
    removed = re.search(r"properties - ARRAY\[(.*?)\]", VIEW, re.S).group(1)
    assert not set(re.findall(r"'(.*?)'", removed)) & set(os_.PROPERTIES)


def download(entities, declared):
    index = MagicMock()
    index.json.return_value = {"entity_count": declared, "resources": [{"name": "entities.ftm.json", "url": "u"}]}
    stream = MagicMock()
    stream.__enter__.return_value.iter_lines.return_value = [json.dumps(e).encode() for e in entities]
    return patch.object(os_.requests, "get", side_effect=[index, stream])


def test_an_incomplete_file_is_refused():
    entities = [entity("a", ["sanction"]), entity("b", ["role.pep"])]
    with download(entities, 2):
        assert [row[0] for row in os_.fetch_rows()] == ["a"]
    with download(entities, 3), pytest.raises(ValueError, match="Incomplete"):
        os_.fetch_rows()


def test_too_few_sanctions_leave_the_table_as_it_is():
    with patch.object(os_, "fetch_rows", return_value=[os_.registry_row(entity("a", ["sanction"]))]), \
         patch.object(os_, "DatabaseManager") as db:
        assert os_.main([]) == 1
    db.assert_not_called()
