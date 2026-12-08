ALTER TABLE institution_output_candidates ADD COLUMN "unitSnapshot" jsonb, ADD COLUMN "unitNodeId" uuid, ADD COLUMN "unitVerifierId" uuid, ADD COLUMN correction text, ADD COLUMN "correctionChangeId" uuid;
CREATE UNIQUE INDEX "institution_output_candidates_correctionChangeId_key" ON institution_output_candidates ("correctionChangeId");
CREATE INDEX "output_assistance_unit" ON institution_output_candidates ("institutionId", "unitNodeId");
