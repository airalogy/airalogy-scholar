BEGIN;
ALTER TABLE institution_directory_runs ADD COLUMN "writerRevision" integer;
CREATE UNIQUE INDEX "directory_credential_binding"
  ON institution_api_credentials (id, "directorySourceId", "institutionId");
CREATE TABLE institution_directory_writers (
  "institutionId" uuid PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
  "sourceId" uuid, "credentialId" uuid, "factSourceId" uuid,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  "factSequence" integer NOT NULL DEFAULT 0 CHECK ("factSequence" >= 0),
  CHECK ("credentialId" IS NULL OR "sourceId" IS NOT NULL),
  FOREIGN KEY ("sourceId","institutionId") REFERENCES institution_directory_sources(id,"institutionId"),
  FOREIGN KEY ("factSourceId","institutionId") REFERENCES institution_directory_sources(id,"institutionId"),
  CONSTRAINT directory_writer_credential_fk FOREIGN KEY ("credentialId","sourceId","institutionId") REFERENCES institution_api_credentials(id,"directorySourceId","institutionId")
);
-- Do not grant a previously unused integration, guess between feeds, or promote pending batches.
WITH historical AS (
  SELECT "institutionId", (array_agg(id))[1] AS id FROM institution_directory_sources
  WHERE "lastAppliedAt" IS NOT NULL GROUP BY "institutionId" HAVING count(*) = 1
), enabled AS (
  SELECT "institutionId" FROM institution_directory_sources WHERE enabled GROUP BY "institutionId" HAVING count(*) = 1
)
INSERT INTO institution_directory_writers ("institutionId","factSourceId","factSequence","sourceId","credentialId",revision)
SELECT s."institutionId", s.id, s."lastSequence",
  CASE WHEN s.enabled AND e."institutionId" IS NOT NULL AND c.n <= 1 THEN s.id END,
  CASE WHEN s.enabled AND e."institutionId" IS NOT NULL AND c.n = 1 AND EXISTS (
    SELECT 1 FROM institution_directory_runs r WHERE r."sourceId" = s.id AND r."credentialId" = c.id AND r.status = 'applied'
  ) THEN c.id END, 1
FROM historical h JOIN institution_directory_sources s ON s.id = h.id
LEFT JOIN enabled e ON e."institutionId" = s."institutionId"
CROSS JOIN LATERAL (
  SELECT count(*) AS n, (array_agg(id))[1] AS id FROM institution_api_credentials
  WHERE "directorySourceId" = s.id AND "revokedAt" IS NULL AND "expiresAt" > now() AND 'directory:sync' = ANY(scopes)
) c;
-- Preview runs cannot reserve an official sequence; credentials cannot occupy one another's retry keys.
DROP INDEX "institution_directory_runs_sourceId_idempotencyKey_key";
DROP INDEX "institution_directory_runs_sourceId_sequence_key";
CREATE UNIQUE INDEX directory_machine_retry ON institution_directory_runs ("sourceId","credentialId","idempotencyKey") WHERE "credentialId" IS NOT NULL;
CREATE UNIQUE INDEX directory_manual_retry ON institution_directory_runs ("sourceId","idempotencyKey") WHERE "credentialId" IS NULL;
CREATE UNIQUE INDEX directory_writer_sequence ON institution_directory_runs ("sourceId","writerRevision",sequence) WHERE "writerRevision" IS NOT NULL;
CREATE INDEX "institution_directory_runs_sourceId_sequence_idx" ON institution_directory_runs ("sourceId",sequence);

-- Also fence applications still running old binaries during a rolling upgrade.
CREATE FUNCTION directory_require_writer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'applied' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'applied') AND NOT EXISTS (
    SELECT 1 FROM institution_directory_writers w JOIN institution_directory_sources s ON s.id = w."sourceId"
    WHERE w."institutionId" = NEW."institutionId" AND w."sourceId" = NEW."sourceId" AND s.enabled
      AND w.revision = NEW."writerRevision" AND (NEW."credentialId" IS NULL OR NEW."credentialId" = w."credentialId")
    FOR SHARE OF w
  ) THEN RAISE EXCEPTION 'Directory batch has no current writer grant'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER directory_apply_fence BEFORE INSERT OR UPDATE OF status ON institution_directory_runs
FOR EACH ROW EXECUTE FUNCTION directory_require_writer();
COMMIT;
