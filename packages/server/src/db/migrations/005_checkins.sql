-- Check-ins: the two of you sitting down over a month, every ten days or so.
--
-- The figures are never stored here. They always come from Actual, computed on
-- demand. A check-in keeps only what the people wrote and what it saw, as ids
-- and tokens, so the next check-in can mark what is new:
--
--   decisions  JSON [{id, text, done, carriedFrom}]
--   seen       JSON {transactions: [Actual ids], insights: [16-hex tokens],
--                    categories: {categoryId: status}}
--
-- No amount and no payee name goes into `seen`. An insight key can name a
-- payee, which is why it is stored as a hash.
CREATE TABLE checkins (
  id           INTEGER PRIMARY KEY,
  month        TEXT NOT NULL,
  held_on      TEXT NOT NULL,
  notes        TEXT NOT NULL DEFAULT '',
  decisions    TEXT NOT NULL DEFAULT '[]',
  seen         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  reviewed_at  TEXT
) STRICT;

-- One check-in per month and day: starting it twice in one sitting returns
-- the same one rather than a second that would hide the first.
CREATE UNIQUE INDEX uq_checkins_month_day ON checkins (month, held_on);
