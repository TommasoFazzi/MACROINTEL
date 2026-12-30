-- Migration 051: register of dated facts
--
-- Run: psql $DATABASE_URL -f migrations/051_fact_register.sql
-- Rollback: migrations/051_fact_register_rollback.sql
--
-- WHY: openspec/changes/dated-fact-memory. Storyline summaries are rewritten from the last
-- five articles without dates, so briefings present old events as new. Facts are linked to
-- articles, not to storylines: regrouping storylines loses nothing. Shadow phase: written
-- daily by scripts/fact_register.py, read by nothing.
--
-- Not exposed to Oracle. Additive, idempotent.

CREATE TABLE IF NOT EXISTS facts (
    id             INTEGER PRIMARY KEY,
    text           TEXT NOT NULL,
    event_date     DATE,                      -- NULL: no source states it
    date_precision TEXT CHECK (date_precision IN ('day', 'month')),
    first_reported DATE NOT NULL,             -- publication day of the earliest source
    claimed_by     TEXT,                      -- who says it, when it is one side's version
    milestone      BOOLEAN NOT NULL DEFAULT FALSE,
    corrects       INTEGER REFERENCES facts(id) ON DELETE SET NULL,   -- the old version stays
    embedding      vector(384) NOT NULL,
    model          TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((event_date IS NULL) = (date_precision IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_facts_first_reported ON facts (first_reported DESC);

CREATE TABLE IF NOT EXISTS fact_articles (
    fact_id      INTEGER NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
    article_id   INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    other_affair BOOLEAN NOT NULL DEFAULT FALSE,    -- the news is not about the article's own story
    PRIMARY KEY (fact_id, article_id)
);
CREATE INDEX IF NOT EXISTS idx_fact_articles_article ON fact_articles (article_id);

-- Articles already read, also those that added no fact.
CREATE TABLE IF NOT EXISTS fact_read_articles (
    article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
    read_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
