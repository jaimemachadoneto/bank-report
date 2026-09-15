-- Transfers this app has joined together inside Actual.
--
-- Kept because the act is not repeatable: a second link on the same pair would
-- be refused by Actual anyway, and the ledger is what lets the app say "already
-- a transfer" without asking the budget on every page load. It also records the
-- Actual ids of both legs, so a link stays traceable after the fact exactly as
-- push_batches keeps the payload of every batch.
CREATE TABLE transfer_links (
  id                         INTEGER PRIMARY KEY,
  transaction_id             INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  counterpart_transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  account_id                 TEXT NOT NULL,
  counterpart_account_id     TEXT NOT NULL,
  actual_txn_id              TEXT NOT NULL,
  counterpart_actual_txn_id  TEXT NOT NULL,
  linked_at                  TEXT NOT NULL
) STRICT;

-- A row belongs to at most one transfer, whichever side of it it sits on. Two
-- indexes rather than one composite key: the pair is unordered, and the
-- database is where that invariant should be impossible to break.
CREATE UNIQUE INDEX uq_transfer_links_row ON transfer_links (transaction_id);
CREATE UNIQUE INDEX uq_transfer_links_counterpart ON transfer_links (counterpart_transaction_id);
