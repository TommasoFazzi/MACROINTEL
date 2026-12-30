#!/usr/bin/env python3
"""
Check that the pipeline image can run every daily step, without network.

Run by .github/workflows/pipeline_image.yml before the image is published. Loads the
models, starts Chromium and imports the module behind each step of daily_pipeline.py
and the evening market fetch.
"""

import importlib
import shutil
import sys

STEP_MODULES = [
    "src.ingestion.pipeline",
    "scripts.process_nlp",
    "scripts.load_to_database",
    "scripts.process_narratives",
    "scripts.compute_communities",
    "scripts.theme_clustering",
    "scripts.extract_entities",
    "scripts.geocode_geonames",
    "scripts.refresh_map_data",
    "scripts.generate_report",
    "scripts.generate_weekly_report",
    "scripts.generate_recap_report",
    "scripts.fetch_daily_market_data",
    "scripts.backfill_outage",
    "scripts.storyline_shadow",
    "scripts.fact_register",
    "scripts.check_source_freshness",
]


def main() -> int:
    for name in STEP_MODULES:
        importlib.import_module(name)
        print(f"import ok: {name}")

    import spacy
    from sentence_transformers import CrossEncoder, SentenceTransformer
    from src.llm.tools.rag_tool import RERANKER_MODEL
    vector = SentenceTransformer("paraphrase-multilingual-MiniLM-L12-v2").encode("prova")
    assert vector.shape == (384,), vector.shape
    CrossEncoder(RERANKER_MODEL).predict([("a", "b")])
    spacy.load("xx_ent_wiki_sm")
    print("models ok")

    from patchright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox"])
        browser.new_page().set_content("<p>ok</p>")
        browser.close()
    print("chromium ok")

    missing = [tool for tool in ("ssh", "autossh", "pg_isready") if not shutil.which(tool)]
    assert not missing, f"missing tools: {missing}"
    print("tunnel tools ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
