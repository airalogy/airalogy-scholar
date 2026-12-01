CREATE TABLE "institution_connector_reports" (
  "credentialId" UUID PRIMARY KEY REFERENCES "institution_api_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "directoryCredentialId" UUID REFERENCES "institution_api_credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "thesisCredentialId" UUID REFERENCES "institution_api_credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "expectedHours" INTEGER NOT NULL DEFAULT 24 CHECK ("expectedHours" BETWEEN 1 AND 720),
  "checkedAt" TIMESTAMPTZ(3),
  "snapshot" JSONB
);
CREATE UNIQUE INDEX "institution_connector_reports_directoryCredentialId_key" ON "institution_connector_reports"("directoryCredentialId");
CREATE UNIQUE INDEX "institution_connector_reports_thesisCredentialId_key" ON "institution_connector_reports"("thesisCredentialId");
