-- NULL means not indexed yet; an empty reading is a completed non-Han name.
-- The API backfills existing names in bounded batches before accepting requests.
ALTER TABLE scholars ADD COLUMN name_pinyin text;
ALTER TABLE institution_people ADD COLUMN name_pinyin text;

-- All directory filters, including the legacy list and facets, use this projection.
-- An institution's correction is valid only for the name it was verified against.
CREATE VIEW institution_scholar_name_index AS
SELECT "personId", "institutionId", "scholarId",
  CASE WHEN manual IS NOT NULL THEN upper(left(manual, 1))
       WHEN registered ~ '^[A-Z]$' THEN registered
       WHEN reading ~ '^[a-z]' THEN upper(left(reading, 1))
       WHEN first_letter ~ '^[A-Z]$' THEN first_letter
       ELSE '#' END AS letter,
  replace(reading, ' ', '') AS spelling,
  replace(regexp_replace(reading, '([a-z])[a-z]*', '\1', 'g'), ' ', '') AS initials
FROM (
  SELECT p.id AS "personId", p."institutionId", p."scholarId", m.manual,
    upper(trim(s.letter_index)) AS registered,
    upper(left(trim(coalesce(s.name, p.name)), 1)) AS first_letter,
    coalesce(m.manual, CASE WHEN s.id IS NULL THEN p.name_pinyin ELSE s.name_pinyin END, '') AS reading
  FROM institution_people p
  LEFT JOIN scholars s ON s.id=p."scholarId"
  LEFT JOIN LATERAL (
    SELECT CASE WHEN overrides->>'pinyinFor'=s.name THEN overrides->>'pinyin' END AS manual
    FROM institution_scholar_profile_revisions
    WHERE "institutionId"=p."institutionId" AND "scholarId"=s.id
    ORDER BY revision DESC LIMIT 1
  ) m ON true
) names;
