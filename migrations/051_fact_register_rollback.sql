-- Rollback for migration 051. Lossy: facts cost money to extract again (about $0.10 per 1,000 articles).
DROP TABLE IF EXISTS fact_read_articles;
DROP TABLE IF EXISTS fact_articles;
DROP TABLE IF EXISTS facts;
