ALTER TABLE institution_memberships ADD COLUMN "displayName" varchar(100);
-- Planning tables are deliberately not referenced by task resolution or login.
CREATE TABLE institution_workflow_drafts (
  "institutionId" uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  "contentType" varchar(32) NOT NULL CHECK ("contentType" IN ('paper','degree_thesis')),
  definition jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY ("institutionId","contentType")
);
CREATE TABLE institution_reviewer_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "institutionId" uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  "internalId" varchar(100) NOT NULL, "normalizedId" varchar(100) NOT NULL,
  role varchar(32) NOT NULL, "nodeId" uuid,
  "endsAt" timestamp(6), notes varchar(2000) NOT NULL, "createdAt" timestamp(6) NOT NULL DEFAULT now()
);
CREATE INDEX "institution_reviewer_plans_institutionId_createdAt_idx" ON institution_reviewer_plans ("institutionId","createdAt");
CREATE UNIQUE INDEX reviewer_plan_scope_unique ON institution_reviewer_plans ("institutionId","normalizedId",role,"nodeId") NULLS NOT DISTINCT;
