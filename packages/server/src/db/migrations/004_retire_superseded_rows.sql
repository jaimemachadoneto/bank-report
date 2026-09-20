-- Retire rows that are in Actual through a twin, and were stuck 'pending' forever.
--
-- uq_txn_pushed_fp makes `fingerprint` unique among pushed rows, globally. When
-- two overlapping statements for one account carry the same transaction, both
-- rows share a fingerprint and only one of them can ever be marked 'pushed' --
-- so selectPushCandidates excludes the twin, correctly, and the twin was left
-- with nowhere to go: 'pending' was its terminal state in practice, while
-- finalizeFileStatus went on counting it as outstanding. Its file stayed
-- 'partially_pushed' with nothing left to send, through every re-check.
--
-- 'superseded' is the state it should have had: the transaction is in Actual,
-- this particular row is not the one that put it there. The match side already
-- said so -- matchRows sets 'already_pushed' from the same fingerprint -- so
-- this only makes the push side agree.
--
-- Historic data only. Going forward the rows are retired as they are created,
-- and the file statuses that depended on them are recomputed at boot.
UPDATE transactions AS t
SET push_state   = 'superseded',
    match_state  = 'already_pushed',
    actual_txn_id = COALESCE(
      t.actual_txn_id,
      (SELECT p.actual_txn_id
         FROM transactions p
        WHERE p.fingerprint = t.fingerprint
          AND p.push_state = 'pushed'
        LIMIT 1))
WHERE t.include = 1
  AND t.push_state IN ('pending', 'failed')
  AND t.fingerprint IS NOT NULL
  AND EXISTS (SELECT 1
                FROM transactions p
               WHERE p.fingerprint = t.fingerprint
                 AND p.push_state = 'pushed');
