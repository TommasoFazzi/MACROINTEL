#!/usr/bin/env python3
"""
Shadow storyline formation: affair cards + the new assembly, next to the live method.

Daily (last step of daily_pipeline.py): takes the new articles, makes their cards (T6),
places them with src/nlp/storyline_assembly.py and saves the result in the
storyline_shadow* tables (migration 050). The live storylines are never touched.

    python scripts/storyline_shadow.py                       # today
    python scripts/storyline_shadow.py --from 2026-11-26     # replay past days up to now, once, at the start
    python scripts/storyline_shadow.py --from 2026-11-26 --count-only   # how many cards that would cost

An article without a card (OpenAI down, no credit) is not placed and is retried for
3 days. Exit 1 when more than half of the cards fail; the pipeline continues anyway.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import List

project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

import numpy as np  # noqa: E402
from psycopg2.extras import Json, execute_values  # noqa: E402

from src.llm.llm_factory import LLMFactory  # noqa: E402
from src.nlp import affair_cards, storyline_assembly as sa  # noqa: E402
from src.storage.database import DatabaseManager  # noqa: E402
from src.utils.logger import get_logger  # noqa: E402
from src.utils.run_summary import report_run_warning  # noqa: E402

logger = get_logger(__name__)

EMBEDDING_MODEL = "paraphrase-multilingual-MiniLM-L12-v2"      # must match articles.full_text_embedding
MAX_CARDS_PER_RUN = 1000        # about $0.13, double when flex is full; a normal day has 100-330 articles
USD_PER_CARD = 0.000126         # measured on 27,000 articles, flex tier, 2026-12-26
RUN_HOUR = time(7, 30, tzinfo=timezone.utc)

# created_at follows arrival, so late articles are taken and a failed day is recovered.
DAILY_WINDOW = "a.created_at > %(now)s - INTERVAL '3 days' AND a.published_date > %(now)s - INTERVAL '7 days'"
# Past days: articles recovered after an outage all share one created_at, so use the publication day.
PAST_WINDOW = "a.published_date > %(now)s - INTERVAL '1 day' AND a.published_date <= %(now)s"

NEW_ARTICLES_SQL = """
    SELECT a.id, a.title, a.full_text, a.full_text_embedding, c.embedding
    FROM articles a
    LEFT JOIN article_affair_cards c ON c.article_id = a.id
    WHERE a.full_text_embedding IS NOT NULL AND {window}
      AND NOT EXISTS (SELECT 1 FROM storyline_shadow_articles l WHERE l.article_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM storyline_shadow_waiting w WHERE w.article_id = a.id)
    ORDER BY a.published_date DESC, a.id
"""


def _utc(ts: datetime) -> datetime:
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def new_articles(cur, now: datetime, past: bool) -> list:
    cur.execute(NEW_ARTICLES_SQL.format(window=PAST_WINDOW if past else DAILY_WINDOW), {"now": now})
    return cur.fetchall()


def add_cards(db, rows: list, encoder, client, limit: int) -> dict:
    """Makes, embeds and saves the missing cards. Returns every known card vector by article id."""
    vectors = {r[0]: r[4] for r in rows if r[4] is not None}
    missing = [(r[0], r[1], r[2]) for r in rows if r[4] is None]
    if len(missing) > limit:
        report_run_warning("Storyline shadow", f"{len(missing)} articles need a card, only {limit} are made in this run")
        missing = missing[:limit]
    if not missing:
        return vectors
    cards = affair_cards.make_cards(missing, client)
    logger.info(f"Affair cards: {len(cards)}/{len(missing)} made, about ${len(missing) * USD_PER_CARD:.3f} "
                f"at flex prices, up to double when flex is full")
    if cards:
        embeddings = encoder.encode([c.text for c in cards.values()], normalize_embeddings=True)
        with db.get_connection() as conn, conn.cursor() as cur:
            execute_values(cur, """
                INSERT INTO article_affair_cards (article_id, article_type, theater, affair, object_of_dispute,
                    stable_actors, development, confidence, embedding, model, prompt_version)
                VALUES %s ON CONFLICT (article_id) DO NOTHING
            """, [(aid, c.article_type, c.theater, c.case, c.object_of_dispute, Json(c.stable_actors), c.development,
                   c.confidence, np.asarray(e), client.model_name, affair_cards.PROMPT_VERSION)
                  for (aid, c), e in zip(cards.items(), embeddings)])
        vectors |= dict(zip(cards, embeddings))
    if len(cards) < len(missing) / 2:
        raise CardsFailed(f"{len(missing) - len(cards)} of {len(missing)} affair cards failed")
    return vectors


class CardsFailed(RuntimeError):
    """Most cards failed: a provider problem, not single bad articles."""


def load_state(cur) -> sa.State:
    cur.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM storyline_shadow")
    state = sa.State(next_id=cur.fetchone()[0])
    cur.execute("""SELECT id, title, status, momentum, article_count, created_at, last_update
                   FROM storyline_shadow WHERE status <> 'archived' ORDER BY id""")
    for sid, title, status, momentum, count, created, updated in cur.fetchall():
        state.storylines[sid] = sa.Storyline(sid, title, status, momentum, count, _utc(created), _utc(updated))
    cur.execute("""
        SELECT s.id, m.text_vector, m.card_vector
        FROM storyline_shadow s
        CROSS JOIN LATERAL (
            SELECT a.full_text_embedding AS text_vector, c.embedding AS card_vector, l.linked_at, l.article_id
            FROM storyline_shadow_articles l
            JOIN articles a ON a.id = l.article_id
            JOIN article_affair_cards c ON c.article_id = l.article_id
            WHERE l.storyline_id = s.id
            ORDER BY l.linked_at DESC, l.article_id DESC LIMIT %s
        ) m
        WHERE s.status IN ('emerging', 'active')
        ORDER BY s.id, m.linked_at, m.article_id
    """, (sa.RECENT_MEMBERS,))
    for sid, text_vector, card_vector in cur.fetchall():
        state.storylines[sid].recent.append(sa.combine(text_vector, card_vector))
    cur.execute("""
        SELECT w.event_id, w.since, a.id, a.title, a.full_text_embedding, c.embedding
        FROM storyline_shadow_waiting w
        JOIN articles a ON a.id = w.article_id
        JOIN article_affair_cards c ON c.article_id = w.article_id
        ORDER BY w.since, w.event_id, a.id
    """)
    events: dict = {}
    for event_id, since, aid, title, text_vector, card_vector in cur.fetchall():
        event = events.setdefault(event_id, sa.Event([], _utc(since)))
        event.articles.append(sa.Article(aid, title or "", sa.combine(text_vector, card_vector)))
    state.waiting = list(events.values())
    return state


def save_state(cur, state: sa.State, result: sa.RunResult, now: datetime) -> None:
    if state.storylines:
        execute_values(cur, """
            INSERT INTO storyline_shadow (id, title, status, momentum, article_count, created_at, last_update)
            VALUES %s ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, momentum = EXCLUDED.momentum,
                article_count = EXCLUDED.article_count, last_update = EXCLUDED.last_update
        """, [(s.id, s.title, s.status, s.momentum, s.article_count, s.created_at, s.last_update)
              for s in state.storylines.values()])
    if result.links:
        execute_values(cur, "INSERT INTO storyline_shadow_articles (article_id, storyline_id, linked_at) VALUES %s",
                       [(aid, sid, now) for aid, sid in result.links.items()])
    cur.execute("DELETE FROM storyline_shadow_waiting")
    waiting = [(a.id, min(x.id for x in e.articles), e.since) for e in state.waiting for a in e.articles]
    if waiting:
        execute_values(cur, "INSERT INTO storyline_shadow_waiting (article_id, event_id, since) VALUES %s", waiting)


def run_day(db, now: datetime, encoder, client, past: bool = False) -> sa.RunResult:
    with db.get_connection() as conn, conn.cursor() as cur:
        rows = new_articles(cur, now, past)
    cards = add_cards(db, rows, encoder, client, MAX_CARDS_PER_RUN)
    articles = [sa.Article(r[0], r[1] or "", sa.combine(r[3], cards[r[0]])) for r in rows if r[0] in cards]
    with db.get_connection() as conn, conn.cursor() as cur:       # one transaction: a crash changes nothing
        state = load_state(cur)
        result = sa.run(state, articles, now)
        if articles:
            save_state(cur, state, result, now)
    open_ = sum(s.status in ("emerging", "active") for s in state.storylines.values())
    logger.info(f"Shadow {now:%Y-%m-%d}: {len(articles)} articles, {len(result.links)} linked, {result.joined} events joined, "
                f"{result.created} new storylines, {len(state.waiting)} waiting, {result.expired} expired, {open_} open")
    return result


def past_days(start: date, now: datetime) -> List[datetime]:
    first = datetime.combine(start, RUN_HOUR)
    return [first + timedelta(days=i) for i in range((now - first).days + 1)] if first <= now else []


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--from", dest="start", type=date.fromisoformat, metavar="YYYY-MM-DD",
                        help="replay the days from this one; only on empty shadow tables")
    parser.add_argument("--count-only", action="store_true", help="with --from: count the articles and stop")
    args = parser.parse_args(argv)
    if args.count_only and not args.start:
        parser.error("--count-only needs --from")

    db, now = DatabaseManager(), datetime.now(timezone.utc)
    if args.start:
        with db.get_connection() as conn, conn.cursor() as cur:
            cur.execute("""SELECT COUNT(*), COUNT(*) FILTER (WHERE c.article_id IS NULL),
                                  EXISTS (SELECT 1 FROM storyline_shadow)
                           FROM articles a LEFT JOIN article_affair_cards c ON c.article_id = a.id
                           WHERE a.full_text_embedding IS NOT NULL
                             AND a.published_date > %s - INTERVAL '1 day' AND a.published_date <= %s""",
                        (datetime.combine(args.start, RUN_HOUR), now))
            total, missing, started = cur.fetchone()
        logger.info(f"{total} articles, {missing} cards to make, about ${missing * USD_PER_CARD:.2f}")
        if args.count_only:
            return 0
        if started:     # past days after newer ones would give storylines a wrong history
            logger.error("The shadow tables already hold storylines: --from works only on empty tables")
            return 1

    try:
        from sentence_transformers import SentenceTransformer
        client, encoder = LLMFactory.get("t6"), SentenceTransformer(EMBEDDING_MODEL)
        for day in past_days(args.start, now) if args.start else []:
            run_day(db, day, encoder, client, past=True)
        run_day(db, now, encoder, client)
    except Exception as e:
        logger.exception("Storyline shadow failed")
        report_run_warning("Storyline shadow", f"{type(e).__name__}: {str(e)[:200]} (live storylines not affected)")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
