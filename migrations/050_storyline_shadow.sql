-- Migration 050: affair cards and the shadow storyline formation
--
-- Run: psql $DATABASE_URL -f migrations/050_storyline_shadow.sql
-- Rollback: migrations/050_storyline_shadow_rollback.sql
--
-- WHY: openspec/changes/clustering-reference-benchmark (design.md, 2026-12-26).
-- Storylines mix unrelated affairs: two random articles of one storyline are about
-- the same affair 37% of the time. An LLM "affair card" per article plus a new
-- assembly (src/nlp/storyline_assembly.py) reached 53% on unseen articles. It runs
-- next to the live method and writes only these tables: nothing reads them yet.
--
-- Not exposed to Oracle. Additive, idempotent.

CREATE TABLE IF NOT EXISTS article_affair_cards (
    article_id        INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
    article_type      TEXT,
    theater           TEXT,
    affair            TEXT NOT NULL,          -- "<parties>: <what is at stake>"
    object_of_dispute TEXT NOT NULL,
    stable_actors     JSONB NOT NULL DEFAULT '[]'::jsonb,
    development       TEXT,
    confidence        TEXT,
    embedding         vector(384) NOT NULL,   -- of "affair. object_of_dispute"
    model             TEXT NOT NULL,
    prompt_version    TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS storyline_shadow (
    id            INTEGER PRIMARY KEY,
    title         TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('emerging', 'active', 'stabilized', 'archived')),
    momentum      DOUBLE PRECISION NOT NULL,
    article_count INTEGER NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL,
    last_update   TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS storyline_shadow_articles (
    article_id   INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,  -- one storyline per article
    storyline_id INTEGER NOT NULL REFERENCES storyline_shadow(id) ON DELETE CASCADE,
    linked_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_storyline_shadow_articles_storyline
    ON storyline_shadow_articles (storyline_id, linked_at DESC);

-- Articles waiting for a storyline. Rows with the same event_id are near-duplicates.
CREATE TABLE IF NOT EXISTS storyline_shadow_waiting (
    article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
    event_id   INTEGER NOT NULL,              -- smallest article id of the event
    since      TIMESTAMPTZ NOT NULL
);
