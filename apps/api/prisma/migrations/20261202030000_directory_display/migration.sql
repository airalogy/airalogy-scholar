-- Display decisions are separate from source identities, scholar links and access grants.
CREATE TABLE institution_roster_settings (
  "institutionId" uuid PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0, policy jsonb NOT NULL
);
CREATE TABLE institution_roster_exceptions (
  "institutionId" uuid NOT NULL, "personId" uuid NOT NULL,
  mode text CHECK(mode IN ('include','exclude')), queued boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("personId","institutionId"),
  FOREIGN KEY ("personId","institutionId") REFERENCES institution_people(id,"institutionId") ON DELETE CASCADE
);
CREATE TABLE institution_roster_events (
  "institutionId" uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  revision integer NOT NULL, "actorId" uuid NOT NULL REFERENCES users(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(), change jsonb NOT NULL,
  PRIMARY KEY ("institutionId",revision)
);
CREATE VIEW roster_approved_works AS
SELECT DISTINCT a."institutionId",a."personId",a."paperId" FROM (
  SELECT b."institutionId",b."personId",b."paperId" FROM institution_paper_author_bindings b
  JOIN paper_authors pa ON pa."paperId"=b."paperId" AND pa."authorId"=b."authorId" AND pa.contributor_type='person'
  UNION ALL
  SELECT p."institutionId",p.id,sp."paperId" FROM institution_people p JOIN scholar_papers sp ON sp."scholarId"=p."scholarId"
) a JOIN paper_claims c ON c."institutionId"=a."institutionId" AND c."paperId"=a."paperId"
JOIN content_review_cases r ON r.id=c."reviewCaseId" AND r."institutionId"=a."institutionId" AND r.status='approved';
CREATE VIEW roster_facts AS
SELECT p."institutionId",p.id,p.name,p."scholarId",p.lifecycle_status AS lifecycle,
 (p.is_active AND p.lifecycle_status='active' AND NOT p.manually_suspended) AS active,
 ARRAY(SELECT DISTINCT code FROM (
   SELECT p.personnel_category AS code UNION ALL
   SELECT i.code FROM institution_person_roles i WHERE i."institutionId"=p."institutionId" AND i."personId"=p.id
    AND i."supersededAt" IS NULL AND i.status='active' AND (i."startsAt" IS NULL OR i."startsAt"<=now())
    AND (i."endsAt" IS NULL OR i."endsAt">now())
 ) roles ORDER BY code) AS codes,
 ARRAY(SELECT DISTINCT unit FROM (
   SELECT unnest(b.college) AS unit UNION ALL
   SELECT n.name FROM institution_org_appointments a JOIN institution_org_positions pos ON pos.id=a."positionId" AND pos."institutionId"=a."institutionId" AND pos.is_active
   JOIN institution_org_nodes n ON n.id=pos."nodeId" AND n."institutionId"=a."institutionId" AND n.is_active
   WHERE a."institutionId"=p."institutionId" AND a."personId"=p.id AND a.status='active'
   AND (a."startsAt" IS NULL OR a."startsAt"<=now()) AND (a."endsAt" IS NULL OR a."endsAt">now())
 ) names WHERE trim(unit)<>'' ORDER BY unit) AS units,
 (SELECT count(*)::int FROM roster_approved_works w WHERE w."institutionId"=p."institutionId" AND w."personId"=p.id) AS works,
 e.mode AS exception, coalesce(e.queued,false) AS queued
FROM institution_people p LEFT JOIN institution_scholar_public_basics b ON b."institutionId"=p."institutionId" AND b."scholarId"=p."scholarId"
LEFT JOIN institution_roster_exceptions e ON e."institutionId"=p."institutionId" AND e."personId"=p.id;
CREATE FUNCTION roster_labels(config jsonb, codes text[]) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',g->>'key','zh',g->>'zh','en',g->>'en') ORDER BY ord),'[]'::jsonb)
 FROM jsonb_array_elements(config->'groups') WITH ORDINALITY gs(g,ord) WHERE (g->'codes') ?| codes
$$;
CREATE FUNCTION roster_listed(config jsonb, codes text[], works int, linked boolean, active boolean, exception text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN exception='exclude' THEN false
   WHEN linked AND coalesce((config->>'keepProfiles')::boolean,true) THEN true
   WHEN NOT active THEN false WHEN exception='include' THEN true
   ELSE EXISTS (SELECT FROM jsonb_array_elements(config->'groups') g WHERE (g->'codes') ?| codes
     AND (g->>'mode'='all' OR (g->>'mode'='works' AND works>0))) END
$$;
CREATE VIEW roster_display AS SELECT f.*, s.policy,
 roster_listed(s.policy,f.codes,f.works,f."scholarId" IS NOT NULL,f.active,f.exception) AS listed,
 CASE WHEN f.active THEN roster_labels(s.policy,f.codes) ELSE '[]'::jsonb END AS labels
FROM roster_facts f LEFT JOIN institution_roster_settings s USING ("institutionId");
