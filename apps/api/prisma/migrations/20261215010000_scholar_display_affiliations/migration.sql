-- These are affiliations for display only; no appointment, permission or identity records.
CREATE TABLE institution_scholar_affiliations (
  "institutionId" uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "scholarId" uuid NOT NULL REFERENCES scholars(id) ON DELETE CASCADE ON UPDATE CASCADE,
  name varchar(100) NOT NULL CHECK (name = trim(name) AND name <> ''),
  role varchar(16) NOT NULL CHECK (role IN ('unspecified','primary','joint')),
  "sourceUrl" varchar(1024),
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("institutionId","scholarId",name)
);

CREATE OR REPLACE VIEW institution_scholar_public_basics AS
SELECT p."institutionId", s.id AS "scholarId", coalesce(r.revision,0) AS revision,
  coalesce(r.overrides,'{}'::jsonb) AS overrides,
  coalesce(r.overrides->>'title', s.title) AS title,
  coalesce(r.overrides->>'bio', s.bio) AS bio,
  coalesce(r.overrides->'research',s.research_directions,'[]'::jsonb) AS research_directions,
  CASE WHEN r.overrides ? 'units' THEN coalesce(u.names,ARRAY[]::text[]) ELSE src.names END AS college,
  CASE WHEN r.overrides ? 'units' THEN coalesce(u.keys,ARRAY[]::text[]) ELSE NULL END AS "unitKeys",
  CASE WHEN r.overrides ? 'units' THEN coalesce(u.items,'[]'::jsonb) ELSE src.items END AS affiliations,
  src.items AS "sourceAffiliations", src.sources AS "affiliationSources"
FROM institution_people p JOIN scholars s ON s.id=p."scholarId"
LEFT JOIN LATERAL (SELECT revision,overrides FROM institution_scholar_profile_revisions
  WHERE "institutionId"=p."institutionId" AND "scholarId"=s.id ORDER BY revision DESC LIMIT 1) r ON true
LEFT JOIN LATERAL (SELECT array_agg(coalesce(n.name, v.item->>'name') ORDER BY v.ord) AS names,
    jsonb_agg(jsonb_build_object('name', coalesce(n.name,v.item->>'name'), 'role',coalesce(v.item->>'role','unspecified')) ORDER BY v.ord) AS items,
    array_agg(CASE WHEN n.id IS NULL THEN 'legacy:' || (v.item->>'name') ELSE 'org:' || n.id::text END ORDER BY v.ord) AS keys
  FROM jsonb_array_elements(r.overrides->'units') WITH ORDINALITY AS v(item,ord)
  LEFT JOIN institution_org_nodes n ON n.id=(v.item->>'id')::uuid AND n."institutionId"=p."institutionId" AND n.is_active
    AND n.node_type IN ('college','school','faculty','department','center','institute','lab','unit')
) u ON true
-- Source units remain independent of administrator corrections. Repeated unit names
-- enrich the original display row, never create another filter option.
CROSS JOIN LATERAL (
  SELECT coalesce(array_agg(d.name ORDER BY d.ord), ARRAY[]::text[]) AS names,
    coalesce(jsonb_agg(jsonb_build_object('name',d.name,'role',coalesce(a.role,'unspecified')) ORDER BY d.ord),'[]'::jsonb) AS items,
    coalesce(jsonb_object_agg(d.name,a."sourceUrl") FILTER (WHERE a."sourceUrl" IS NOT NULL),'{}'::jsonb) AS sources
  FROM (
    SELECT name, min(ord) AS ord FROM (
      SELECT trim(c.label) AS name, c.ord FROM unnest(s.college) WITH ORDINALITY c(label,ord)
      UNION ALL
      SELECT f.name, cardinality(s.college)+f.ordinal+1 FROM institution_scholar_affiliations f
        WHERE f."institutionId"=p."institutionId" AND f."scholarId"=s.id
    ) raw WHERE name <> '' GROUP BY name
  ) d LEFT JOIN institution_scholar_affiliations a ON a."institutionId"=p."institutionId" AND a."scholarId"=s.id AND a.name=d.name
) src;
