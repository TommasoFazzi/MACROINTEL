-- Migration 053: the year of each figure in country_profiles.
--
-- data_year was the constant 2023 on every row, whatever year each figure had: it is emptied.
-- figure_years holds {"gdp_usd": 2025, "debt_to_gdp": 2022}; a missing key means "not recorded".
-- Filled by scripts/load_world_bank.py. Additive, idempotent.

ALTER TABLE country_profiles ADD COLUMN IF NOT EXISTS figure_years JSONB NOT NULL DEFAULT '{}'::jsonb;
-- NUMERIC(6,3) stops at 999.999: one larger value made the loader lose every country.
ALTER TABLE country_profiles
    ALTER COLUMN gdp_growth          TYPE NUMERIC(10,3),
    ALTER COLUMN inflation           TYPE NUMERIC(10,3),
    ALTER COLUMN debt_to_gdp         TYPE NUMERIC(10,3),
    ALTER COLUMN current_account_pct TYPE NUMERIC(10,3);
UPDATE country_profiles SET data_year = NULL WHERE data_year IS NOT NULL;
COMMENT ON COLUMN country_profiles.data_year IS 'Unused since migration 053: see figure_years';
