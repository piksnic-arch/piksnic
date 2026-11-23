-- Free studios get 1 GB (about 3,500 photos, enough for the Starter plan's 2,000) so the whole service
-- stays inside the free cloud storage while piksnic grows. Paid plans raise storage_gb.
UPDATE studios SET storage_gb = 1 WHERE storage_gb = 10;
