ALTER TABLE "papers"
  ADD COLUMN "conference_name" VARCHAR(500),
  ADD COLUMN "preprint_platform" VARCHAR(500),
  ADD COLUMN "volume" VARCHAR(100),
  ADD COLUMN "issue" VARCHAR(100),
  ADD COLUMN "article_number" VARCHAR(100),
  ADD COLUMN "authors_complete" BOOLEAN NOT NULL DEFAULT false;

-- An ordered legacy list alone is not evidence of completeness. Only carry
-- forward audited full Crossref repairs whose exact byline still matches.
UPDATE papers p SET authors_complete = true
WHERE p.publication_metadata_source = 'crossref'
  AND p.bibliography_revision = 1
  AND EXISTS (
    SELECT 1 FROM paper_sources s WHERE s."paperId" = p.id
      AND s.provider = 'crossref' AND s.external_id = p.normalized_doi
  )
  AND EXISTS (
    SELECT 1 FROM paper_metadata_events e WHERE e."paperId" = p.id
      AND e.source = 'crossref_backfill' AND e.action = 'updated'
      AND e.after_snapshot->>'normalized_doi' = p.normalized_doi
      AND jsonb_array_length(e.after_snapshot->'author_links') > 0
      AND (SELECT jsonb_agg(jsonb_build_array(a."authorId", a.display_name, a."order") ORDER BY a."order")
           FROM paper_authors a WHERE a."paperId" = p.id
           HAVING bool_and(a.order_verified AND a.source = 'bibliography_import')
              AND min(a."order") = 1 AND max(a."order") = count(*) AND count(DISTINCT a."order") = count(*))
          = (SELECT jsonb_agg(jsonb_build_array(x->'authorId', x->'display_name', x->'order') ORDER BY n)
             FROM jsonb_array_elements(e.after_snapshot->'author_links') WITH ORDINALITY AS t(x,n))
  );
