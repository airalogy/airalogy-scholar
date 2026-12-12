-- Preserve every human attribution. A system draft has no applicant until a person submits it.
CREATE UNIQUE INDEX "thesis_credential_institution" ON "institution_api_credentials" ("id", "institutionId");
ALTER TABLE "degree_theses"
  ADD COLUMN "importCredentialId" UUID,
  ALTER COLUMN "submittedBy" DROP NOT NULL,
  ADD CONSTRAINT "degree_thesis_import_source_fk" FOREIGN KEY ("importCredentialId", "institutionId")
    REFERENCES "institution_api_credentials" ("id", "institutionId") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT thesis_origin_required CHECK (
    ("submittedBy" IS NOT NULL OR "importCredentialId" IS NOT NULL) AND
    ("importCredentialId" IS NULL OR nullif(btrim(institution_reference), '') IS NOT NULL)
  );
ALTER TABLE "degree_thesis_versions"
  ALTER COLUMN "createdBy" DROP NOT NULL,
  ADD CONSTRAINT thesis_machine_version CHECK ("createdBy" IS NOT NULL OR
    (version_number = 1 AND visibility = 'restricted'));
ALTER TABLE "content_review_cases"
  ALTER COLUMN "submittedBy" DROP NOT NULL,
  ADD CONSTRAINT thesis_unsubmitted_applicant CHECK ("submittedBy" IS NOT NULL OR
    (content_type = 'degree_thesis' AND status = 'draft' AND "submittedAt" IS NULL));
ALTER TABLE "content_review_actions"
  ADD COLUMN "importCredentialId" UUID,
  ALTER COLUMN "actorId" DROP NOT NULL,
  ADD CONSTRAINT "review_action_import_source_fk" FOREIGN KEY ("importCredentialId", "institutionId")
    REFERENCES "institution_api_credentials" ("id", "institutionId") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT review_actor_kind CHECK (
    ("actorId" IS NOT NULL AND "importCredentialId" IS NULL AND action NOT IN ('draft_imported','import_receipt'))
    OR ("actorId" IS NULL AND "importCredentialId" IS NOT NULL AND action IN ('draft_imported','import_receipt'))
  );

CREATE OR REPLACE FUNCTION scholar_capture_review_actor_name() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."actorId" IS DISTINCT FROM OLD."actorId" OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
      OR NEW."importCredentialId" IS DISTINCT FROM OLD."importCredentialId" THEN
      RAISE EXCEPTION 'Review action actor identity is immutable';
    END IF;
    NEW.actor_name := OLD.actor_name;
    NEW.assignee_name := OLD.assignee_name;
    RETURN NEW;
  END IF;
  IF NEW."importCredentialId" IS NOT NULL THEN
    SELECT left(c.name, 200) INTO STRICT NEW.actor_name
      FROM institution_api_credentials c
      JOIN degree_theses t ON t."importCredentialId" = c.id AND t."institutionId" = c."institutionId"
      WHERE c.id = NEW."importCredentialId" AND c."institutionId" = NEW."institutionId"
        AND t."reviewCaseId" = NEW."caseId" AND c.scopes = ARRAY['theses:import']::varchar[]
        AND c."revokedAt" IS NULL AND c."expiresAt" > now();
  ELSE
    SELECT left(u.name, 200) INTO NEW.actor_name FROM users u WHERE u.id = NEW."actorId";
  END IF;
  SELECT left(p.name, 200) INTO NEW.assignee_name FROM institution_people p
    WHERE p.id = NEW.assignee_id AND p."institutionId" = NEW."institutionId";
  RETURN NEW;
END;
$$;
