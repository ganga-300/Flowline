-- pollingSince: when a polling trigger started watching (publish, turn on, or a changed
-- trigger). Its first check treats everything after this as new, so an issue/email/message
-- created between publishing and the first check still runs.
-- lastPolledAt: when a check last finished, shown on the Flow card.
ALTER TABLE "Trigger" ADD COLUMN "pollingSince" TIMESTAMP(3);
ALTER TABLE "Trigger" ADD COLUMN "lastPolledAt" TIMESTAMP(3);
