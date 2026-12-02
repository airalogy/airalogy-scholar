-- A submission grant shares the lifecycle of scoped grants, but is not a review group.
ALTER TABLE institution_reviewer_grants DROP CONSTRAINT reviewer_grant_validity;
ALTER TABLE institution_reviewer_grants ADD CONSTRAINT reviewer_grant_validity CHECK (
  role IN ('library_intake', 'department', 'library_final', 'supervisor', 'responsible', 'unit_submitter')
  AND ("endsAt" IS NULL OR "endsAt" > "startsAt")
  AND (role NOT IN ('department', 'unit_submitter') OR "nodeId" IS NOT NULL)
);
