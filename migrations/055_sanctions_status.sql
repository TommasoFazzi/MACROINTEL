-- Migration 055: v_sanctions_public shows only sanctions, and says which kind.
--
-- sanctions_registry was loaded with the whole OpenSanctions file: about 96% of its rows are
-- politicians, relatives of politicians, tender exclusions and company registers, and Oracle
-- presented every match as "sanctioned". The view now keeps only entries with a sanction topic:
--   sanctioned       on a sanctions list
--   counter          on a list of countries such as Russia, China, Iran or Turkey
--   controlled       owned or controlled by a sanctioned party, not listed itself
--   linked           other direct link to a sanctioned party, not listed itself
-- It works on the rows already in the table and on those of the new loader. More personal
-- fields are removed. Idempotent; the table is not touched.

CREATE OR REPLACE VIEW v_sanctions_public AS
SELECT
    id, caption, schema_type, aliases, countries, datasets,
    properties - ARRAY[
        'birthDate', 'birthPlace', 'birthCountry', 'address', 'addressEntity', 'idNumber', 'taxNumber',
        'innCode', 'passportNumber', 'nationalId', 'socialSecurityNumber', 'registrationNumber',
        'phone', 'email', 'motherName', 'fatherName', 'appearance', 'notes'
    ] AS properties,
    first_seen, last_seen, last_updated,
    CASE
        WHEN properties->'topics' ? 'sanction'         THEN 'sanctioned'
        WHEN properties->'topics' ? 'sanction.counter' THEN 'counter'
        WHEN properties->'topics' ? 'sanction.control' THEN 'controlled'
        ELSE 'linked'
    END AS status
FROM sanctions_registry
WHERE properties->'topics' ?| ARRAY['sanction', 'sanction.counter', 'sanction.control', 'sanction.linked'];

COMMENT ON VIEW v_sanctions_public IS
    'Sanctions only, with status (sanctioned, counter, controlled, linked) and without personal data. '
    'Use this view in all Oracle 2.0 tool queries instead of the base table. '
    'first_seen is the day OpenSanctions recorded the entry, not the day of the sanction.';
