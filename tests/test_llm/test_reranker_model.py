"""The reranker is named in code and downloaded by name in the images: the names must match."""

from pathlib import Path

import pytest

from src.llm.tools.rag_tool import RERANKER_MODEL

ROOT = Path(__file__).parents[2]


@pytest.mark.parametrize("path", ["Dockerfile", ".github/workflows/outage_backfill.yml"])
def test_images_download_the_reranker_the_code_loads(path):
    lines = [line for line in (ROOT / path).read_text().splitlines() if "CrossEncoder('" in line]
    assert lines and all(f"CrossEncoder('{RERANKER_MODEL}')" in line for line in lines)
