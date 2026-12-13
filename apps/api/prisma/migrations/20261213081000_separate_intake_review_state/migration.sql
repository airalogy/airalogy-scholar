-- Review readiness is independent of collection. Do not infer approval or
-- publication, touch human work in progress, or rewrite immutable receipts.
BEGIN;
ALTER TABLE content_review_cases DROP CONSTRAINT thesis_unsubmitted_applicant;
UPDATE content_review_cases AS r
SET status = 'not_submitted'
WHERE r.status = 'draft' AND (
  (r.content_type = 'paper' AND r."intakePolicyId" IS NOT NULL) OR
  (r.content_type = 'degree_thesis' AND EXISTS (
    SELECT 1 FROM degree_theses AS t
    WHERE t."reviewCaseId" = r.id AND t."institutionId" = r."institutionId"
      AND t."importCredentialId" IS NOT NULL
  ))
);
ALTER TABLE content_review_cases
  ADD CONSTRAINT thesis_unsubmitted_applicant CHECK ("submittedBy" IS NOT NULL OR
    (content_type = 'degree_thesis' AND (
      (status = 'not_submitted' AND "submittedAt" IS NULL) OR "intakePolicyId" IS NOT NULL
    ))),
  ADD CONSTRAINT imported_review_origin CHECK (
    status <> 'not_submitted' OR content_type = 'degree_thesis' OR
    (content_type = 'paper' AND "intakePolicyId" IS NOT NULL)
  );
COMMIT;
