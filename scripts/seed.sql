-- Local only: the sample site on port 3004. Safe to run again.
INSERT OR IGNORE INTO sites (id, name, public_key, origins, timezone)
VALUES ('sample', 'Fern & Field', 'sample-site', '["http://localhost:3004"]', 'Europe/London');
