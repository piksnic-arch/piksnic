-- Subscription plans (limits in PLANS in worker/index.js): free, starter, pro, studio, enterprise; billing monthly/yearly.
-- upload_limit is now only used for Enterprise (custom limit). The free plan is 1,100 photo uploads for life.
ALTER TABLE studios ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE studios ADD COLUMN billing TEXT NOT NULL DEFAULT '';
UPDATE studios SET upload_limit = 1100 WHERE upload_limit = 1000;
