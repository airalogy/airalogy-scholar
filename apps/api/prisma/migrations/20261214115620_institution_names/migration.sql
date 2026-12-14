-- Only an independently approved name may be indefinite. Admission stays time limited.
ALTER TABLE "institution_directory_corrections" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "institution_directory_corrections" ADD CONSTRAINT correction_deadline_required
  CHECK (field = 'name' OR "expiresAt" IS NOT NULL);

-- Current identity labels only. Source records and historical action snapshots remain intact.
CREATE VIEW scholar_person_names AS
  SELECT p.id, p."institutionId", p."userId",
         coalesce(nullif(btrim(m."displayName"), ''), p.name) AS name
    FROM institution_people p
    LEFT JOIN institution_memberships m ON m."institutionId"=p."institutionId" AND m."userId"=p."userId";

CREATE FUNCTION scholar_account_name(inst uuid, uid uuid) RETURNS text
LANGUAGE sql STABLE STRICT AS $$
  SELECT coalesce(nullif(btrim(m."displayName"), ''), nullif(btrim(p.name), ''), u.name)
    FROM users u
    LEFT JOIN institution_memberships m ON m."institutionId"=inst AND m."userId"=u.id
    LEFT JOIN institution_people p ON p."institutionId"=inst AND p."userId"=u.id
   WHERE u.id=uid;
$$;

CREATE OR REPLACE FUNCTION scholar_capture_review_task_names() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE inst uuid;
BEGIN
  SELECT s."institutionId" INTO inst FROM content_review_step_instances s WHERE s.id=NEW."stepId";
  IF TG_OP = 'INSERT' OR NEW."personId" IS DISTINCT FROM OLD."personId" THEN
    SELECT left(p.name, 200) INTO NEW.person_name FROM scholar_person_names p WHERE p."institutionId"=inst AND p.id = NEW."personId";
  ELSE NEW.person_name := OLD.person_name; END IF;
  IF TG_OP = 'INSERT' OR NEW."assignedPersonId" IS DISTINCT FROM OLD."assignedPersonId" THEN
    SELECT left(p.name, 200) INTO NEW.assigned_person_name FROM scholar_person_names p WHERE p."institutionId"=inst AND p.id = NEW."assignedPersonId";
  ELSE NEW.assigned_person_name := OLD.assigned_person_name; END IF;
  IF TG_OP = 'INSERT' OR NEW."nodeId" IS DISTINCT FROM OLD."nodeId" THEN
    SELECT left(n.name, 200) INTO NEW.node_name FROM institution_org_nodes n WHERE n.id = NEW."nodeId";
  ELSE NEW.node_name := OLD.node_name; END IF;
  IF TG_OP = 'INSERT' OR NEW."completedBy" IS DISTINCT FROM OLD."completedBy" THEN
    NEW.completed_by_name := scholar_account_name(inst, NEW."completedBy");
  ELSE NEW.completed_by_name := OLD.completed_by_name; END IF;
  RETURN NEW;
END;
$$;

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
    NEW.actor_name := scholar_account_name(NEW."institutionId", NEW."actorId");
  END IF;
  SELECT left(p.name, 200) INTO NEW.assignee_name FROM scholar_person_names p
    WHERE p.id = NEW.assignee_id AND p."institutionId" = NEW."institutionId";
  RETURN NEW;
END;
$$;
