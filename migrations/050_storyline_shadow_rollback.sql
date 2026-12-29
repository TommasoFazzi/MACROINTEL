-- Rollback for migration 050. Lossy: cards cost money to make again (about $0.13 per 1,000 articles).
DROP TABLE IF EXISTS storyline_shadow_waiting;
DROP TABLE IF EXISTS storyline_shadow_articles;
DROP TABLE IF EXISTS storyline_shadow;
DROP TABLE IF EXISTS article_affair_cards;
