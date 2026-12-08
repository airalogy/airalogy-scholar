CREATE TABLE institution_output_policy (
 "institutionId" uuid PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
 revision integer NOT NULL, policy jsonb NOT NULL
);
CREATE TABLE institution_output_candidates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "institutionId" uuid NOT NULL,
 "claimId" uuid NOT NULL REFERENCES paper_claims(id) ON DELETE CASCADE,
 "authorId" uuid NOT NULL, "personId" uuid NOT NULL,
 material text NOT NULL, revision integer NOT NULL DEFAULT 1, "policyRevision" integer NOT NULL,
 source text NOT NULL, stages jsonb NOT NULL, cursor integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'offered', hidden boolean NOT NULL DEFAULT false, campus boolean NOT NULL,
 "changeId" uuid UNIQUE, "siteEligible" boolean NOT NULL DEFAULT false, cleared boolean NOT NULL DEFAULT false,
 history jsonb NOT NULL, "createdAt" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("personId","institutionId") REFERENCES institution_people(id,"institutionId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "output_candidate_identity" ON institution_output_candidates("institutionId","claimId","authorId","personId");
CREATE INDEX "output_candidate_inbox" ON institution_output_candidates("institutionId","personId","createdAt");
CREATE INDEX "output_candidate_queue" ON institution_output_candidates("institutionId",status,"createdAt");
