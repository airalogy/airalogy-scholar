-- Separate role codes keep earlier servers from treating named grants as shared authority.
ALTER TABLE institution_reviewer_grants ADD COLUMN workflow_scope varchar(32);
ALTER TABLE institution_reviewer_grants DROP CONSTRAINT reviewer_grant_validity;
ALTER TABLE institution_reviewer_grants ADD CONSTRAINT reviewer_grant_validity CHECK (
  ("endsAt" IS NULL OR "endsAt" > "startsAt")
  AND (
    (workflow_scope IS NULL AND role IN ('library_intake', 'department', 'library_final', 'supervisor', 'responsible', 'unit_submitter')
      AND (role NOT IN ('department', 'unit_submitter') OR "nodeId" IS NOT NULL))
    OR
    (workflow_scope IS NOT NULL AND workflow_scope ~ '^(paper|degree_thesis):([1-9]|10)$'
      AND role IN ('stage_library_intake', 'stage_department', 'stage_library_final')
      AND (role <> 'stage_department' OR "nodeId" IS NOT NULL))
  )
);
CREATE UNIQUE INDEX reviewer_stage_active ON institution_reviewer_grants ("institutionId", workflow_scope)
  WHERE workflow_scope IS NOT NULL AND "revokedAt" IS NULL;
