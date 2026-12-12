-- AlterTable
ALTER TABLE "content_review_cases" ADD COLUMN     "collectedAt" TIMESTAMP(6),
ADD COLUMN     "intakeIssue" VARCHAR(64),
ADD COLUMN     "intakePolicyId" UUID;

-- AlterTable
ALTER TABLE "degree_thesis_versions" ADD COLUMN     "fulltext_embargo_until" DATE,
ADD COLUMN     "fulltext_visibility" VARCHAR(32),
ADD COLUMN     "release_reference" VARCHAR(240);

-- CreateTable
CREATE TABLE "institution_intake_policies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "institutionId" UUID NOT NULL,
    "credentialId" UUID NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "revision" INTEGER NOT NULL,
    "mode" VARCHAR(32) NOT NULL,
    "metadata" VARCHAR(32) NOT NULL,
    "fulltext" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institution_intake_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "institution_intake_policies_credentialId_kind_revision_key" ON "institution_intake_policies"("credentialId", "kind", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "institution_intake_policies_id_institutionId_kind_key" ON "institution_intake_policies"("id", "institutionId", "kind");

-- AddForeignKey
ALTER TABLE "institution_intake_policies" ADD CONSTRAINT "institution_intake_policies_credentialId_institutionId_fkey" FOREIGN KEY ("credentialId", "institutionId") REFERENCES "institution_api_credentials"("id", "institutionId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "content_review_cases" ADD CONSTRAINT "content_review_cases_intakePolicyId_institutionId_content__fkey" FOREIGN KEY ("intakePolicyId", "institutionId", "content_type") REFERENCES "institution_intake_policies"("id", "institutionId", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Only explicit, versioned institutional decisions can take a system draft further.
ALTER TABLE institution_intake_policies ADD CONSTRAINT intake_policy_bounds CHECK (
  revision > 0 AND length(btrim(reason)) >= 3
  AND kind IN ('paper','degree_thesis')
  AND mode IN ('draft','review','collect','publish')
  AND metadata IN ('restricted','institution','public')
  AND fulltext IN ('restricted',metadata)
  AND ((mode = 'publish') = (metadata <> 'restricted'))
  AND (kind <> 'paper' OR (metadata <> 'institution' AND fulltext = 'restricted'))
);
ALTER TABLE degree_thesis_versions
  ADD CONSTRAINT thesis_fulltext_bounds CHECK (
    fulltext_visibility IS NULL OR fulltext_visibility IN ('restricted',visibility)
  ),
  DROP CONSTRAINT thesis_machine_version,
  ADD CONSTRAINT thesis_machine_version CHECK ("createdBy" IS NOT NULL OR
    (version_number = 1 AND (visibility = 'restricted' OR
       (visibility IN ('public','institution') AND nullif(btrim(release_reference),'') IS NOT NULL AND fulltext_visibility IS NOT NULL))));
ALTER TABLE content_review_cases
  DROP CONSTRAINT thesis_unsubmitted_applicant,
  ADD CONSTRAINT thesis_unsubmitted_applicant CHECK ("submittedBy" IS NOT NULL OR
    (content_type = 'degree_thesis' AND ((status = 'draft' AND "submittedAt" IS NULL) OR "intakePolicyId" IS NOT NULL)));
ALTER TABLE content_review_actions
  DROP CONSTRAINT review_actor_kind,
  ADD CONSTRAINT review_actor_kind CHECK (
    ("actorId" IS NOT NULL AND "importCredentialId" IS NULL AND action NOT IN ('draft_imported','import_receipt','intake_collected','intake_published','intake_submitted','intake_held'))
    OR ("actorId" IS NULL AND "importCredentialId" IS NOT NULL AND action IN ('draft_imported','import_receipt','intake_collected','intake_published','intake_submitted','intake_held'))
  );
-- Retain the existing immutable actor-name trigger, with an extra policy check for machine decisions.
CREATE FUNCTION scholar_check_intake_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action IN ('intake_collected','intake_published','intake_submitted','intake_held') AND NOT EXISTS (
    SELECT 1 FROM content_review_cases r
      JOIN institution_intake_policies p ON p.id = r."intakePolicyId"
      WHERE r.id = NEW."caseId" AND p."credentialId" = NEW."importCredentialId"
        AND (NEW.action = 'intake_held' OR
          (NEW.action = 'intake_collected' AND p.mode = 'collect') OR
          (NEW.action = 'intake_published' AND p.mode = 'publish') OR
          (NEW.action = 'intake_submitted' AND p.mode = 'review'))
  ) THEN RAISE EXCEPTION 'Missing matching intake policy'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER intake_decision_guard BEFORE INSERT ON content_review_actions
  FOR EACH ROW EXECUTE FUNCTION scholar_check_intake_decision();
