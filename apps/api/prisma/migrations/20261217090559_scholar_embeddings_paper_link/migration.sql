-- Preserve snapshots, including unresolved or deleted papers. Do not match by title.
BEGIN;
ALTER TABLE "scholar_embeddings" ADD COLUMN     "paper_id" UUID,
ALTER COLUMN "doi" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "scholar_embeddings_paper_id_idx" ON "scholar_embeddings"("paper_id");

-- Resolve a DOI only once. Both the legacy column and the identifier registry
-- must point to the same paper. Never infer new scholar links from the index.
WITH identifiers AS (
  SELECT normalized_doi AS doi, id AS paper_id FROM papers WHERE normalized_doi IS NOT NULL
  UNION
  SELECT normalized_value, "paperId" FROM paper_identifiers WHERE scheme = 'doi'
), unambiguous AS (
  SELECT doi, (array_agg(paper_id))[1] AS paper_id
  FROM identifiers WHERE doi <> '' GROUP BY doi HAVING count(*) = 1
)
UPDATE scholar_embeddings e
SET paper_id = u.paper_id
FROM unambiguous u
WHERE u.doi = regexp_replace(lower(trim(e.doi)), '^(https?://(dx[.])?doi[.]org/|doi:[[:space:]]*)', '')
  AND NOT EXISTS (
    SELECT 1 FROM unnest(e.scholar_ids) AS previous(scholar_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM scholar_papers sp
      WHERE sp."paperId" = u.paper_id AND sp."scholarId" = previous.scholar_id
    )
  );

-- AddForeignKey
ALTER TABLE "scholar_embeddings" ADD CONSTRAINT "scholar_embeddings_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "papers"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

COMMIT;
