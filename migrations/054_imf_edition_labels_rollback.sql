-- Rollback of migration 054. Run it together with the code that wrote the old labels.

UPDATE macro_forecasts SET vintage = 'auto_202603' WHERE vintage = '2025-10';
UPDATE macro_forecasts SET vintage = 'auto_202605' WHERE vintage = '2026-04';
