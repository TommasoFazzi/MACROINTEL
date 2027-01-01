-- Rollback of migration 055: the view of migration 034. Run it together with the previous code.

DROP VIEW IF EXISTS v_sanctions_public;
CREATE OR REPLACE VIEW v_sanctions_public AS
SELECT
    id,
    caption,
    schema_type,
    aliases,
    countries,
    datasets,
    properties
        - 'birthDate'
        - 'birthPlace'
        - 'address'
        - 'idNumber'
        - 'taxNumber'
        - 'passportNumber'
        - 'nationalId'
        - 'registrationNumber'
        - 'phone'
        - 'email' AS properties,
    first_seen,
    last_seen,
    last_updated
FROM sanctions_registry;

COMMENT ON VIEW v_sanctions_public IS
    'PII-sanitized view of sanctions_registry. '
    'Strips: birthDate, birthPlace, address, idNumber, taxNumber, passportNumber, '
    'nationalId, registrationNumber, phone, email. '
    'Use this view in all Oracle 2.0 tool queries instead of the base table.';
