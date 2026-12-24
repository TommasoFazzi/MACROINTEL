"""The extractor must survive several asyncio.run() calls (one per recovery batch)."""
import asyncio
import time

from src.ingestion.content_extractor import ContentExtractor


def test_second_event_loop_extracts_contended_domain(monkeypatch):
    extractor = ContentExtractor()

    def slow_page(url, html=None):
        time.sleep(0.01)
        return {"text": "body", "extraction_method": "trafilatura"}

    monkeypatch.setattr(extractor, "extract_content", slow_page)
    for _ in range(2):
        # 8 links on one domain: more than its semaphore admits, so tasks have to wait on it
        batch = [{"link": f"https://example.org/{i}", "title": str(i)} for i in range(8)]
        out = asyncio.run(extractor._extract_batch_async(batch))
        assert [a.get("extraction_error") for a in out] == [None] * 8
        assert all(a["extraction_success"] for a in out)
