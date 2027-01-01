-- Rollback for migration 052. Deploy the previous code first: the current one needs both columns.
DROP FUNCTION IF EXISTS macro_roll_factor(TEXT, TEXT, DATE, DATE);
DROP INDEX IF EXISTS idx_macro_roll;
ALTER TABLE macro_indicators DROP COLUMN IF EXISTS roll_ratio;
ALTER TABLE macro_indicators DROP COLUMN IF EXISTS read_at;
