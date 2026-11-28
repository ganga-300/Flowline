-- Listing a user's Flows (the dashboard) read the whole Zap table: 58 ms with 300,000 Flows,
-- 2.5 ms with this index (docs/28-capacity-baseline.md).
CREATE INDEX "Zap_userId_idx" ON "Zap"("userId");

-- Flows that use a connected account (Apps page "used in", disconnect turning them off).
CREATE INDEX "Trigger_connectionId_idx" ON "Trigger"("connectionId");
CREATE INDEX "Step_connectionId_idx" ON "Step"("connectionId");
