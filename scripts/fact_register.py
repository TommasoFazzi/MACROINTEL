#!/usr/bin/env python3
"""
Daily update of the register of dated facts (migration 051), shadow phase.

After storyline_shadow.py: reads the articles that entered a shadow storyline and were not
read yet, and records what they add (src/nlp/fact_register.py, tier T6). Nothing reads the
register yet.

    python scripts/fact_register.py
    python scripts/fact_register.py --count-only     # how many articles, about what cost

A batch whose call fails is not marked as read and is retried on the next run. Exit 1 when
more than half of the batches fail; the pipeline continues anyway.
"""

from __future__ import annotations

import argparse
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Dict, List, Set, Tuple

project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

import numpy as np  # noqa: E402
from psycopg2.extras import execute_values  # noqa: E402

from src.llm.llm_factory import LLMFactory  # noqa: E402
from src.nlp import fact_register as fr  # noqa: E402
from src.storage.database import DatabaseManager  # noqa: E402
from src.utils.logger import get_logger  # noqa: E402
from src.utils.run_summary import report_run_warning  # noqa: E402

logger = get_logger(__name__)

EMBEDDING_MODEL = "paraphrase-multilingual-MiniLM-L12-v2"
MAX_ARTICLES = 600              # a normal day has about 150
USD_PER_ARTICLE = 0.0001        # measured on 403 articles, flex tier, 2026-12-30
WORKERS = 8
MAX_SECONDS = 900               # then no new call starts and the work done is saved
MEMORY_DAYS = 90                # facts offered to the model; older ones stay in the table

UNREAD_SQL = """
    SELECT l.storyline_id, a.id, a.title, a.full_text, a.published_date::date, a.source,
           COALESCE(NULLIF(c.development, ''), a.title, '')
    FROM storyline_shadow_articles l
    JOIN articles a ON a.id = l.article_id
    JOIN article_affair_cards c ON c.article_id = a.id
    WHERE a.published_date IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM fact_read_articles r WHERE r.article_id = a.id)
    ORDER BY l.linked_at, a.published_date, a.id
    LIMIT %s
"""


def load_facts(cur) -> Tuple[List[fr.Fact], int]:
    """Recent facts with their sources, and the next free id."""
    cur.execute("""
        SELECT f.id, f.text, f.first_reported, f.embedding, f.event_date, f.date_precision, f.claimed_by,
               f.milestone, f.corrects,
               ARRAY(SELECT article_id FROM fact_articles WHERE fact_id = f.id AND NOT other_affair),
               ARRAY(SELECT article_id FROM fact_articles WHERE fact_id = f.id AND other_affair)
        FROM facts f WHERE f.first_reported > CURRENT_DATE - %s
    """, (MEMORY_DAYS,))
    facts = [fr.Fact(*row) for row in cur.fetchall()]
    cur.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM facts")
    return facts, cur.fetchone()[0]


def story_members(cur, storyline_ids: List[int]) -> Dict[int, Set[int]]:
    cur.execute("""SELECT storyline_id, ARRAY_AGG(article_id) FROM storyline_shadow_articles
                   WHERE storyline_id = ANY(%s) GROUP BY storyline_id""", (storyline_ids,))
    return {sid: set(ids) for sid, ids in cur.fetchall()}


def read_stories(register: fr.Register, stories: Dict[int, List[fr.Article]], members: Dict[int, Set[int]],
                 client) -> Tuple[List[int], int, int]:
    """Ids of the articles read, number of failed batches, number of batches not started in time."""
    deadline = time.monotonic() + MAX_SECONDS
    read, failed, late = [], [], []

    def read_chain(storyline_ids: List[int]) -> None:
        for sid in storyline_ids:
            for batch in fr.batches(stories[sid]):
                if time.monotonic() > deadline:
                    late.append(sid)
                elif register.update(members[sid], batch, client):
                    read.extend(a.id for a in batch)
                else:
                    failed.append(sid)

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(read_chain, fr.chains(stories)))
    return read, len(failed), len(late)


def save(cur, register: fr.Register, read: List[int], model: str) -> None:
    facts = [register.facts[i] for i in sorted(register.changed)]
    if facts:
        execute_values(cur, """
            INSERT INTO facts (id, text, event_date, date_precision, first_reported, claimed_by, milestone,
                               corrects, embedding, model, prompt_version)
            VALUES %s ON CONFLICT (id) DO UPDATE SET event_date = EXCLUDED.event_date,
                date_precision = EXCLUDED.date_precision, first_reported = EXCLUDED.first_reported
        """, [(f.id, f.text, f.event_date, f.precision, f.first_reported, f.claimed_by, f.milestone, f.corrects,
               np.asarray(f.vector), model, fr.PROMPT_VERSION) for f in facts])
        execute_values(cur, "INSERT INTO fact_articles (fact_id, article_id, other_affair) VALUES %s ON CONFLICT DO NOTHING",
                       [(f.id, a, False) for f in facts for a in f.article_ids]
                       + [(f.id, a, True) for f in facts for a in f.side_article_ids])
    if read:
        execute_values(cur, "INSERT INTO fact_read_articles (article_id) VALUES %s ON CONFLICT DO NOTHING",
                       [(a,) for a in read])


def run(db, encoder, client) -> bool:
    """False when most batches failed."""
    with db.get_connection() as conn, conn.cursor() as cur:
        cur.execute(UNREAD_SQL, (MAX_ARTICLES,))
        rows = cur.fetchall()
        facts, next_id = load_facts(cur)
        members = story_members(cur, list({r[0] for r in rows}))
    if not rows:
        logger.info("Fact register: no new articles in the shadow storylines")
        return True
    if len(rows) == MAX_ARTICLES:
        report_run_warning("Fact register", f"more than {MAX_ARTICLES} articles to read: the rest waits for the next run")

    vectors = encoder.encode([r[6] for r in rows], normalize_embeddings=True)
    stories: Dict[int, List[fr.Article]] = {}
    for (sid, aid, title, text, published, source, _), vector in zip(rows, vectors):
        stories.setdefault(sid, []).append(fr.Article(aid, title or "", text or "", published, source or "", vector))

    register = fr.Register(encoder, facts, next_id)
    started = time.monotonic()
    read, failed, late = read_stories(register, stories, members, client)
    with db.get_connection() as conn, conn.cursor() as cur:       # one transaction: a crash changes nothing
        save(cur, register, read, client.model_name)

    new = [f for i, f in register.facts.items() if i >= next_id]
    logger.info(f"Fact register {date.today()}: {len(read)}/{len(rows)} articles read in {time.monotonic() - started:.0f}s, "
                f"{len(new)} new facts ({sum(f.event_date is not None for f in new)} dated, "
                f"{sum(f.corrects is not None for f in new)} corrections), {len(register.changed) - len(new)} known facts "
                f"with new sources, {len(register.rejected)} answers rejected, about ${len(rows) * USD_PER_ARTICLE:.3f}")
    for reason in register.rejected[:10]:
        logger.info(f"Rejected: {reason}")
    if failed or late:
        report_run_warning("Fact register", f"{failed} batches failed, {late} not started in time: retried on the next run")
    return failed <= sum(len(fr.batches(a)) for a in stories.values()) / 2


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--count-only", action="store_true", help="count the articles to read and stop")
    args = parser.parse_args(argv)
    try:
        db = DatabaseManager()
        if args.count_only:
            with db.get_connection() as conn, conn.cursor() as cur:
                cur.execute(UNREAD_SQL, (MAX_ARTICLES,))
                count = len(cur.fetchall())
            logger.info(f"{count} articles to read, about ${count * USD_PER_ARTICLE:.3f}")
            return 0
        from sentence_transformers import SentenceTransformer
        return 0 if run(db, SentenceTransformer(EMBEDDING_MODEL), LLMFactory.get("t6")) else 1
    except Exception as e:
        logger.exception("Fact register failed")
        report_run_warning("Fact register", f"{type(e).__name__}: {str(e)[:200]} (briefings not affected)")
        return 1


if __name__ == "__main__":
    sys.exit(main())
