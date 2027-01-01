-- Migration 052: when a macro value was read, and futures contract changes.
--
-- read_at    When the value was read from its source. A Yahoo session close still moves until the
--            New York day is over, so a row read earlier is provisional. NULL = unknown (older rows).
--            updated_at cannot tell this: its trigger fires on every recompute of derived columns.
-- roll_ratio Set only on the first session of a new futures contract: previous close of the new
--            contract / previous close of the old one. Derived columns multiply earlier values by it.

ALTER TABLE macro_indicators ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE macro_indicators ADD COLUMN IF NOT EXISTS roll_ratio NUMERIC(12,8) CHECK (roll_ratio > 0);

CREATE INDEX IF NOT EXISTS idx_macro_roll ON macro_indicators (indicator_key, date) WHERE roll_ratio IS NOT NULL;

-- Factor that puts a value of from_date on the contract of to_date (1 when no contract changed).
CREATE OR REPLACE FUNCTION macro_roll_factor(p_key TEXT, p_country TEXT, from_date DATE, to_date DATE)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(EXP(SUM(LN(roll_ratio))), 1)
    FROM macro_indicators
    WHERE indicator_key = p_key AND country_code = p_country
      AND date > from_date AND date <= to_date AND roll_ratio IS NOT NULL
$$;
