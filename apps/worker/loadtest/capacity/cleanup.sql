-- TEST ONLY. Removes everything seed.sql created (users lt_u_*; their Flows, triggers, steps,
-- runs and connections go with them through the ON DELETE CASCADE foreign keys).
DELETE FROM "User" WHERE id LIKE 'lt\_u\_%';
