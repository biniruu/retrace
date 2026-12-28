-- When the daily cleanup ran, and how many visits it deleted.
CREATE TABLE cleanups (
  ran_at INTEGER PRIMARY KEY,
  deleted INTEGER NOT NULL
);
