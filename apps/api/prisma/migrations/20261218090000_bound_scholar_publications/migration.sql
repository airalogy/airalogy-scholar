BEGIN;

-- A byline must still exist on the approved paper in the same institution.
-- A legacy profile import, a name match or a submitted claim is not a binding.
CREATE VIEW institution_bound_publications AS
SELECT b.id, b."institutionId", b."personId", b."paperId", b."authorId", ip."scholarId"
FROM institution_paper_author_bindings b
JOIN institution_people ip ON ip.id = b."personId" AND ip."institutionId" = b."institutionId"
JOIN paper_authors pa ON pa."paperId" = b."paperId" AND pa."authorId" = b."authorId"
WHERE ip.is_active AND ip.lifecycle_status = 'active' AND NOT ip.manually_suspended
  AND pa.contributor_type = 'person'
  AND EXISTS (
    SELECT FROM paper_claims pc
    JOIN content_review_cases rc ON rc.id = pc."reviewCaseId" AND rc."institutionId" = pc."institutionId"
    WHERE pc."paperId" = b."paperId" AND pc."institutionId" = b."institutionId"
      AND rc.status = 'approved' AND rc.content_type = 'paper'
  )
  -- A second claim must not bypass an open objection for the same byline.
  AND NOT EXISTS (
    SELECT FROM institution_output_candidates c
    JOIN paper_claims pc ON pc.id = c."claimId" AND pc."institutionId" = c."institutionId"
    WHERE pc."paperId" = b."paperId" AND c."institutionId" = b."institutionId"
      AND c."personId" = b."personId" AND c."authorId" = b."authorId"
      AND (c.hidden OR c.status <> 'confirmed' OR c.correction <> 'upheld')
  );

-- Roster counts also cover members who do not yet have a separate scholar profile.
CREATE OR REPLACE VIEW roster_approved_works AS
SELECT "institutionId", "personId", "paperId" FROM institution_bound_publications;

-- Imported links only curate order and representative works. Never require a
-- second write to publish a confirmed attribution, or serve an orphaned link.
CREATE VIEW institution_scholar_publications AS
SELECT b.id, b."institutionId", b."paperId", b."authorId", b."scholarId",
  coalesce(s.policy->>'audience','site') <> 'site' AS "requiresLogin",
  coalesce(sp.is_representative, false) AS is_representative, sp.display_order
FROM institution_bound_publications b
JOIN roster_facts r ON r."institutionId" = b."institutionId" AND r.id = b."personId"
LEFT JOIN institution_roster_settings s ON s."institutionId" = b."institutionId"
LEFT JOIN scholar_papers sp ON sp."paperId" = b."paperId" AND sp."scholarId" = b."scholarId"
-- This row itself establishes the 'has works' test. Do not count all the
-- scholar's publications once for every author on every paper.
WHERE b."scholarId" IS NOT NULL AND roster_listed(s.policy, r.codes, 1, true, true, r.exception);

COMMIT;
