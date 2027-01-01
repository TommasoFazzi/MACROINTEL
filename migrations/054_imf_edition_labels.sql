-- Migration 054: the real edition of the IMF forecasts.
--
-- macro_forecasts.vintage held the month of the download (auto_202603, auto_202605), not the
-- edition. Readers take MAX(vintage): 'auto_...' sorts after '2026-10', so the old rows would
-- hide every newer edition. Downloaded 2026-03-31 -> October 2025; 2026-05-08 -> April 2026.
-- Idempotent: a second run finds no old labels.

UPDATE macro_forecasts SET vintage = '2025-10' WHERE vintage = 'auto_202603';
UPDATE macro_forecasts SET vintage = '2026-04' WHERE vintage = 'auto_202605';
COMMENT ON COLUMN macro_forecasts.vintage IS 'IMF edition, YYYY-MM (2026-10 = October 2026)';
