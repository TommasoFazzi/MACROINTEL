-- Rollback of 053, only after deploying the previous code. data_year stays empty: its value was wrong.
-- The wider percentage columns stay: narrowing them could fail on the loaded values.
ALTER TABLE country_profiles DROP COLUMN IF EXISTS figure_years;
