-- Importers own scholars; a local editor only appends field-level overrides.
CREATE TABLE institution_scholar_profile_revisions (
  "institutionId" uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "scholarId" uuid NOT NULL REFERENCES scholars(id) ON DELETE CASCADE ON UPDATE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  "actorId" uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  overrides jsonb NOT NULL CHECK (jsonb_typeof(overrides)='object'),
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes)='object'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("institutionId","scholarId",revision)
);
-- A single read projection backs the editor, public profile, and directory counters.
CREATE VIEW institution_scholar_public_basics AS
SELECT p."institutionId", s.id AS "scholarId", coalesce(r.revision,0) AS revision,
  coalesce(r.overrides,'{}'::jsonb) AS overrides,
  coalesce(r.overrides->>'title', s.title) AS title,
  coalesce(r.overrides->>'bio', s.bio) AS bio,
  coalesce(r.overrides->'research',s.research_directions,'[]'::jsonb) AS research_directions,
  CASE WHEN r.overrides ? 'units' THEN coalesce(u.names,ARRAY[]::text[]) ELSE s.college::text[] END AS college,
  CASE WHEN r.overrides ? 'units' THEN coalesce(u.keys,ARRAY[]::text[]) ELSE NULL END AS "unitKeys"
FROM institution_people p JOIN scholars s ON s.id=p."scholarId"
LEFT JOIN LATERAL (SELECT revision,overrides FROM institution_scholar_profile_revisions
  WHERE "institutionId"=p."institutionId" AND "scholarId"=s.id ORDER BY revision DESC LIMIT 1) r ON true
LEFT JOIN LATERAL (SELECT array_agg(coalesce(n.name, v.item->>'name') ORDER BY v.ord) AS names,
    array_agg(CASE WHEN n.id IS NULL THEN 'legacy:' || (v.item->>'name') ELSE 'org:' || n.id::text END ORDER BY v.ord) AS keys
  FROM jsonb_array_elements(r.overrides->'units') WITH ORDINALITY AS v(item,ord)
  LEFT JOIN institution_org_nodes n ON n.id=(v.item->>'id')::uuid AND n."institutionId"=p."institutionId" AND n.is_active
    AND n.node_type IN ('college','school','faculty','department','center','institute','lab','unit')
) u ON true;
