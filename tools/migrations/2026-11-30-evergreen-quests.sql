-- Evergreen quest catalog (v2.3.124 finding).
-- Production had ZERO rows in quests: active quests were only ever
-- generated contextually by VibePromotionService (24h expiry, needs an
-- active user location), so the Quests feature showed every real user
-- an empty board. These five standing quests make the feature
-- functional and give the prod battery a real accept/complete cycle.
-- Rewards follow the generator's 10-50 FWB convention.
-- Idempotent: re-running inserts nothing (title match).

INSERT INTO quests (title, description, type, token_reward, is_active, expires_at)
SELECT 'First Steps', 'Complete your profile and say hello to the community.', 'onboarding', 15, 1, '2030-01-01 00:00:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM quests WHERE title = 'First Steps');

INSERT INTO quests (title, description, type, token_reward, is_active, expires_at)
SELECT 'Social Spark', 'Connect with someone new today - send a message, make a friend.', 'social', 20, 1, '2030-01-01 00:00:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM quests WHERE title = 'Social Spark');

INSERT INTO quests (title, description, type, token_reward, is_active, expires_at)
SELECT 'Dear Diary', 'Write a journal entry about your day.', 'journal', 15, 1, '2030-01-01 00:00:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM quests WHERE title = 'Dear Diary');

INSERT INTO quests (title, description, type, token_reward, is_active, expires_at)
SELECT 'Neighborhood Explorer', 'Discover who and what is happening nearby.', 'geo_discovery', 25, 1, '2030-01-01 00:00:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM quests WHERE title = 'Neighborhood Explorer');

INSERT INTO quests (title, description, type, token_reward, is_active, expires_at)
SELECT 'Quest Master Path', 'Complete 5 quests and claim the master reward.', 'meta', 50, 1, '2030-01-01 00:00:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM quests WHERE title = 'Quest Master Path');
