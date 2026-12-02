ALTER TABLE institution_connector_reports
  ADD COLUMN "controlEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN "intervalMinutes" integer NOT NULL DEFAULT 60 CHECK ("intervalMinutes" BETWEEN 5 AND 10080),
  ADD COLUMN "nextCheckAt" timestamptz(3),
  ADD COLUMN "requestedAt" timestamptz(3),
  ADD COLUMN "dispatchedAt" timestamptz(3);
