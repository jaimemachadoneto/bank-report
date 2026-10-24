import { num, str, type InsightFormat, type InsightParams } from './insight-params.js';
/**
 * English is the source of truth: `Messages` is derived from this object, so a
 * missing or mistyped key in another language is a compile error.
 *
 * Interpolated strings are functions rather than templates with placeholders —
 * that keeps parameters type-checked and needs no runtime format parser.
 */
export const en = {
  locale: 'en-GB',
  languageName: 'English',

  app: {
    name: 'Bank Report',
    back: 'Statements',
    addStatement: 'Add statement',
    processing: 'Processing',
    uploadFailed: 'The file could not be uploaded.',
    language: 'Language',
    dismiss: 'Dismiss',
  },

  backups: {
    title: 'Backups',
    open: 'Backups',
    intro:
      'A consistent copy of this app\u2019s database is written every day, so the cluster\u2019s volume snapshot has something whole to capture rather than a database mid-write.',
    empty: 'No backup has been taken yet.',
    runNow: 'Back up now',
    backedUp: 'Backup written',
    running: 'Backing up',
    download: 'Download',
    restore: 'Restore',
    kind: {
      database: 'Database',
      'actual-cache': 'Actual cache',
      replaced: 'Replaced by a restore',
    },
    cacheHint: 'Unpack this by hand. Deleting /data/actual re-downloads the budget instead.',
    now: 'Now',
    counts: (files: number, transactions: number) =>
      `${files} ${files === 1 ? 'statement' : 'statements'}, ${transactions} ${transactions === 1 ? 'transaction' : 'transactions'}`,
    pushed: (n: number) => `${n} already sent to Actual`,
    uploadTitle: 'Restore from a file',
    uploadHint: 'A database downloaded from here, or kept somewhere else.',
    uploadChoose: 'Choose a database file',
    pendingTitle: 'A restore is waiting for you to confirm it',
    pendingFrom: (source: string) => `From ${source}`,
    pendingNothingChanged: 'Nothing has changed yet.',
    pendingAfter: 'After restoring',
    pendingKept:
      'The app restarts to apply this. The database you have now is kept as a backup, so it can be undone.',
    confirm: 'Restore and restart',
    cancel: 'Cancel',
    confirmed: 'Restarting to apply the restore. Reload the page in a moment.',
    refused: {
      not_a_database: 'That file is not a SQLite database.',
      corrupt: 'SQLite reports that this file is damaged.',
      wrong_schema: 'That database did not come from this app, or came from a newer version of it.',
      none_staged: 'There is nothing waiting to be restored.',
      not_found: 'That backup is no longer there.',
    },
    failed: 'That did not work.',
  },

  layout: {
    title: 'Confirm the columns',
    body: 'No bank-specific layout matched this file, so the columns were guessed. Confirm them once and every file from this bank will be read the same way — including this one.',
    open: 'Confirm the columns',
    sheet: (name: string) => `Sheet "${name}"`,
    truncated: 'Showing the first rows only.',
    column: (n: number) => `Column ${n + 1}`,
    roles: {
      booked: 'Date',
      value: 'Value date',
      concept: 'Description',
      amount: 'Amount',
      debit: 'Paid out',
      credit: 'Paid in',
      balance: 'Balance',
    },
    unused: 'Not used',
    labelLabel: 'Name this layout',
    labelHint: 'Optional. Shown wherever this confirmation is listed.',
    needsDateAndAmount:
      'A date column and either an amount, or both paid-in and paid-out, are required.',
    apply: 'Confirm and read again',
    applying: 'Reading again',
    downloadOriginal: 'Download the original',
    refused: {
      not_found: 'That file is no longer there.',
      not_parsed: 'This file has not been read far enough to map columns onto.',
      no_original:
        'The original file is no longer stored, so it cannot be read again. The next upload of this layout will use the columns you confirm.',
      already_pushed:
        'Some of this file is already in Actual, so it cannot be read again from scratch.',
    },
    applied: 'Read again with your columns',
  },

  inbox: {
    pending: 'Pending',
    history: 'History',
    emptyTitle: 'No statements yet',
    emptyBody:
      'Drop a .xls file from your bank anywhere on the page. Nothing reaches Actual until you approve it.',
    chooseFile: 'Choose file',
    dropHint: 'Drop statements here',
    dropHintAction: 'or choose a file',
    dropOverlayTitle: 'Drop the statement',
    dropOverlayBody: '.xls files exported from your bank',
    openFile: (filename: string) => `Open ${filename}`,
  },

  /** Said out loud after every upload, because a drop that changes nothing looks
      exactly like a drop that failed. */
  upload: {
    imported: (filename: string, rows: number) =>
      `${filename}: read ${rows} ${rows === 1 ? 'transaction' : 'transactions'}.`,
    needsAccount: (filename: string) =>
      `${filename}: read, and waiting for you to say whose it is.`,
    duplicate: (filename: string, previous: string) =>
      filename === previous
        ? `${filename} was already imported. Nothing changed.`
        : `${filename} is the same file as ${previous}, already imported. Nothing changed.`,
    parseFailed: (filename: string) => `${filename} could not be read. Open it to see why.`,
    failed: (filename: string, reason: string) => `${filename} was not imported: ${reason}`,
  },

  statement: {
    noAccount: 'No account',
    noAccountAssigned: 'No account assigned',
    movements: (n: number) => `${n} transactions`,
    alreadyInActual: (n: number) => `${n} already in Actual`,
    toReview: (n: number) => `${n} to review`,
    newCount: 'new',
  },

  file: {
    metricMovements: 'Transactions',
    metricInActual: 'Already in Actual',
    metricNew: 'New',
    metricReview: 'To review',
    send: (n: number) => `Send ${n} to Actual`,
    recheck: 'Check again',
    blockedByWarning: 'A warning is blocking the send',
    nothingNew: 'There are no new transactions',
    parseFailedTitle: 'This file could not be read',
    parseFailedBody:
      'No header row naming the date and amount columns was found. Check that this is a transaction export rather than a summary.',
    readingNotes: 'Reading notes',
    discarded: (n: number) => `Discarded rows (${n})`,
    discardedBody:
      'Nothing disappears silently: every row that was not imported is listed with its reason.',
    row: (n: number) => `row ${n}`,
    show: 'Show',
    hide: 'Hide',
  },

  row: {
    skip: 'Skip',
    include: 'Include',
    excluded: "Won't be sent",
    skipTitle: (payee: string) => `Leave "${payee}" out of the send`,
    includeTitle: (payee: string) => `Send "${payee}" after all`,
  },

  transfers: {
    title: 'Transfers between your accounts',
    intro:
      'These are the two sides of one movement between two of your own accounts. Sending them makes each pair a single Actual transfer rather than two unrelated transactions.',
    toAccount: (account: string) => `to ${account}`,
    pairedWith: (amount: string, filename: string, date: string) =>
      `Paired with ${amount} in ${filename} on ${date}.`,
    waiting: (account: string) =>
      `The statement for ${account} has not been uploaded yet. This one is still sent as normal — nothing is held back.`,
    beyondWindow: (days: number) =>
      `These are ${days} days apart, more than the 7 days Actual looks across, so sending both would create two transactions rather than one.`,
    linked: 'This is one transfer in Actual.',
    linkedOn: (date: string) => `Linked on ${date}.`,
    willLink: 'It becomes one transfer as soon as both sides have been sent.',
    link: 'Make it a transfer',
    linking: 'Linking',
    linkHint:
      'Both sides are in Actual. Linking them edits those two transactions and creates nothing: they take each other as payee, and Actual clears their category as it does for any transfer. The note of this statement is kept on both.',
    linkFailed: 'Actual did not make this pair a transfer.',
    refused: {
      missing_transaction: 'One of the two transactions is no longer in Actual.',
      already_transfer: 'Actual already holds this pair as a transfer.',
      reconciled: 'One of the two transactions is reconciled, so Actual will not change it.',
      account_mismatch: 'One of the two transactions has been moved to another account.',
      amounts_not_opposite: 'The two amounts are no longer exact opposites.',
      no_transfer_payee: 'Actual has no transfer payee for one of the two accounts.',
    },
    ruleTitle: 'Until then, this rule in Actual does the same job',
    ruleCondition: (token: string) => `If imported payee contains "${token}"`,
    ruleAction: (account: string) => `then set payee to ${account}`,
    ruleWhy:
      'The rule runs on every import from then on, so a transfer whose other statement never arrives here still becomes one.',
  },

  table: {
    caption: 'Statement transactions',
    date: 'Date',
    concept: 'Description',
    amount: 'Amount',
    balance: 'Balance',
    status: 'Status',
    empty: 'This file has no transactions.',
    comparedWith: 'Compared with what is in Actual',
    noConcept: 'no description',
  },

  fileStatus: {
    uploaded: 'Uploaded',
    parsed: 'Read',
    parse_failed: 'Could not be read',
    duplicate: 'Duplicate',
    needs_account: 'Account missing',
    account_resolved: 'Account assigned',
    matched: 'Ready to send',
    pushing: 'Sending',
    consolidated: 'Consolidated',
    partially_pushed: 'Partially sent',
    push_failed: 'Send failed',
  },

  matchState: {
    pending: 'Not checked',
    already_pushed: 'Already sent',
    matched: 'In Actual',
    ambiguous: 'Review',
    unmatched: 'New',
  },

  discardReason: {
    BLANK: 'Empty row',
    REPEATED_HEADER: 'Repeated header',
    FOOTER_TOTAL: 'Totals row',
    NO_DATE: 'No readable date',
    NO_AMOUNT: 'No readable amount',
  },

  needsAccount: {
    title: 'Choose the account for this statement',
    reason: {
      no_evidence:
        'The file carries no identifier and none of its transactions match anything already in the budget.',
      below_threshold:
        'There are clues, but none strong enough to assign the account without risking a mistake.',
      ambiguous: 'Two accounts fit almost equally well.',
      currency_mismatch: 'The statement currency does not match the budget currency.',
    },
    candidates: 'Candidate accounts',
    assignTo: 'Assign to',
    choosePlaceholder: 'Choose an account…',
    assign: 'Assign account',
    assigning: 'Assigning',
    remember: 'Remember for future files from this bank',
    rememberHint:
      'The file layout and any IBAN or card number it contains will be saved. You can delete this later.',
    cardWarning: (accountName: string) =>
      `You are assigning a card statement to ${accountName}, which does not look like a card account. If that account already receives the card settlements, the amounts would be counted twice.`,
  },

  login: {
    subtitle: 'Sign in to continue.',
    password: 'Password',
    signIn: 'Sign in',
    signingIn: 'Signing in',
    signOut: 'Sign out',
    failed: 'That password is not right.',
    expired: 'Your session ended. Sign in again.',
  },

  push: {
    title: 'Send to Actual',
    preparing: 'Asking Actual what it will do',
    willAdd: 'will be added as new transactions',
    willMerge: 'will be merged into transactions Actual already has',
    willLink: 'will be joined into transfers between your own accounts',
    linkHint:
      'Both sides are in Actual, so each pair becomes one transfer instead of two transactions. Nothing new is created: the two transactions are linked, they take each other as payee, and Actual clears their category the way it does for any transfer.',
    mergeHint:
      'Actual looks seven days either side, wider than this app does, so it recognises a few rows as ones it already holds. Merging updates the existing transaction instead of creating a second one.',
    nothing: 'There is nothing left to send.',
    confirm: (n: number) => `Send ${n}`,
    sending: 'Sending',
    cancel: 'Cancel',
    done: (added: number, merged: number) =>
      `Sent: ${added} added, ${merged} merged into existing transactions.`,
    linked: (n: number) =>
      `${n} ${n === 1 ? 'pair was' : 'pairs were'} joined into a transfer between your accounts.`,
    partial: (failed: number) =>
      `${failed} ${failed === 1 ? 'transaction' : 'transactions'} did not go through. Nothing was duplicated — check against Actual and send again.`,
    verify: 'Check against Actual',
    verifying: 'Checking',
    verified: (confirmed: number, reopened: number) =>
      reopened === 0
        ? `Actual holds all ${confirmed}. Nothing left to send.`
        : `Actual holds ${confirmed}; ${reopened} still need sending.`,
    refused: {
      no_account: 'Assign an account before sending.',
      blocked_by_diagnostic: 'A warning above is blocking the send.',
      push_in_progress: 'A send is already running for this file.',
      not_found: 'This file no longer exists.',
      run_not_found: 'There is no send to check.',
    },
  },

  diagnostics: {
    PHANTOM_ROWS_TRIMMED: (declared: number, actual: number) =>
      `The sheet declared ${declared} rows but only ${actual} contain data; ${declared - actual} phantom rows were ignored.`,
    DUPLICATE_ROW_GROUP: (count: number, date: string, amount: string) =>
      `${count} identical transactions on ${date} for ${amount}. Each one counts as a distinct transaction.`,
    BALANCE_CHAIN_BROKEN: (mismatches: number, links: number) =>
      `The running balance does not reconcile: ${mismatches} of ${links} links disagree. Sending is blocked until this is resolved.`,
    NO_BALANCE_COLUMN: 'This statement has no balance column, so continuity could not be verified.',
    GENERIC_PROFILE_USED:
      'There is no known layout for this bank. The columns were inferred from the header row — confirm them once and they will be remembered.',
    CARD_INTO_ACCOUNT_WARNING:
      'This card statement is about to be assigned to an account that already receives the card settlements. The amounts would be counted twice.',
    AMBIGUOUS_ACCOUNT: 'Several accounts fit this statement equally well.',
  },

  explain: {
    alreadyPushedTitle: 'Already sent from here',
    alreadyPushedBody:
      'This app has already sent this row to Actual once, so it will not be sent again.',
    certainTitle: 'Identified with certainty',
    certainBody:
      'This row carries the identifier this app gave it, and that identifier already exists in Actual. There is no doubt.',
    acceptedTitle: (pct: string) => `Match accepted (${pct})`,
    acceptedDetail: (dayPhrase: string, conceptPct: string) =>
      `Same exact amount and ${dayPhrase}, with a description that is ${conceptPct} similar.`,
    acceptedFallback: 'Matches a transaction that is already in the budget.',
    acceptedClear: (threshold: string, marginPct: string) =>
      `It clears the ${threshold} required and beats the runner-up by ${marginPct}.`,
    acceptedAlone: (threshold: string) =>
      `It clears the ${threshold} required and there is no other candidate to confuse it with.`,
    ambiguousTitle: 'Why this is doubtful',
    ambiguousTie: (count: number, best: string, runnerUp: string) =>
      `${count} transactions in Actual fit almost equally well (${best} and ${runnerUp}).`,
    ambiguousTieDetail: (margin: string) =>
      `Less than ${margin} separates them, so picking one would be guessing. We would rather ask than link the wrong one.`,
    ambiguousLow: (best: string, threshold: string) =>
      `The best candidate reaches ${best}, below the ${threshold} we require to accept it.`,
    ambiguousWeakConcept: (dayPhrase: string) =>
      `The amount and date line up (${dayPhrase}), but the description barely matches: this could be a different transaction for the same amount.`,
    ambiguousModerate: 'The clues point the right way, but not enough to decide on their own.',
    ambiguousNotSent: 'It will not be sent until you confirm it.',
    newTitle: 'Why this is new',
    newNoCandidates: (days: number) =>
      `There is no transaction in Actual for this exact amount within ${days} days of this date.`,
    newWeak: (count: number, best: string, floor: string) =>
      `${count === 1 ? 'One candidate was' : `${count} candidates were`} considered, but the best reaches only ${best}, below the ${floor} minimum.`,
    newAmountOnly: 'The amount matches, but the description is unrelated.',
    newNoResemblance: 'There is not enough resemblance to treat it as the same transaction.',
    newWillSend: 'It will be sent as a new transaction.',
    pendingTitle: 'Not checked yet',
    pendingBody:
      'Until this file has an account assigned there is nothing to compare it against in Actual.',
    sameDay: 'the same day',
    daysAfter: (n: number) => `${n} ${n === 1 ? 'day' : 'days'} later in Actual`,
    daysBefore: (n: number) => `${n} ${n === 1 ? 'day' : 'days'} earlier in Actual`,
    fileNoEvidenceTitle: 'Why the account is missing',
    fileNoEvidence: [
      'The file carries no IBAN or card number, and its opening balance does not match any account.',
      'None of its transactions appear in the budget either, so there is nothing to deduce it from.',
      'Choose the account once and it will be remembered for future files from this bank.',
    ],
    fileBelowThreshold: (accountName: string, pct: string) =>
      `The best candidate is "${accountName}" at ${pct} confidence, below the 65% needed to assign it automatically.`,
    fileBelowThresholdFallback: 'There are clues, but none strong enough.',
    fileBelowThresholdWhy:
      'Rather than risk putting the transactions in the wrong account, it stops and asks.',
    fileAmbiguous: (a: string, pctA: string, b: string, pctB: string) =>
      `"${a}" (${pctA}) and "${b}" (${pctB}) fit almost equally well.`,
    fileAmbiguousFallback: 'Two accounts fit equally well.',
    fileAmbiguousWhy: 'The difference between them is too small to decide without guessing.',
    fileCurrencyMismatch: 'The statement currency does not match the budget currency.',
    fileParseFailedTitle: 'Why it could not be read',
    fileParseFailed: [
      'No header row naming the date and amount columns was found.',
      'Check that this is a transaction export rather than a summary or a report.',
    ],
    fileReadyTitle: 'Ready to send',
    fileReadyCompared: (accountName: string) => `Every row was compared against "${accountName}".`,
    fileReadyCounts: (matched: number, newCount: number) =>
      `${matched} were already in the budget and ${newCount} are new.`,
    fileReadyAmbiguous: (n: number) =>
      `${n} doubtful ${n === 1 ? 'row remains' : 'rows remain'} and will not be sent until you review them.`,
    fileReadyNoAmbiguous: 'There are no doubtful rows.',
  },

  report: {
    open: 'Check-in',
    title: 'Check-in',
    dayOf: (day: number, total: number) => `Day ${day} of ${total}`,
    closed: 'Month closed',
    previous: 'Previous month',
    next: 'Next month',
    refresh: 'Refresh',
    refreshed: 'Up to date with Actual',
    loadFailed: 'The report could not be built.',
    dataReady: {
      title: 'Is the data ready?',
      allCurrent: 'Every account is up to date',
      upTo: (date: string) => `up to ${date}`,
      noData: 'no transactions',
      behind: (days: number) => `${days} days behind`,
      uncategorised: (count: number) => `${count} uncategorised`,
      addStatements: 'Add statements',
    },
    hero: {
      saved: 'Saved so far',
      savedClosed: 'Saved this month',
      income: 'Income',
      spent: 'Spent',
      ofReference: (amount: string) => `of ${amount} budgeted`,
      ofAverage: (amount: string, months: number) =>
        `of ${amount}, your average over ${months === 1 ? 'the last month' : `${months} months`}`,
      expected: (amount: string) => `A typical month has spent ${amount} by today`,
      vsLastMonth: 'vs same day last month',
      vsAverage: 'vs average',
      savingsRate: 'Savings rate',
      projected: (amount: string) => `Heading for ${amount} this month`,
      averageReference: (months: number) =>
        months === 0
          ? 'Actual has no budget amounts for this month, and there is not yet a complete month to compare with.'
          : `Actual has no budget amounts for this month, so each category is compared with its average over ${months === 1 ? 'the last complete month' : `the last ${months} complete months`}.`,
    },
    sections: {
      totals: 'Income and spending',
      insights: 'What stands out',
      budget: 'Budget vs actual',
      moves: 'Moves between envelopes',
      whereItWent: 'Where it went',
      pace: 'Spending pace',
      trend: 'Last 12 months',
      saved: 'Saved each month',
      merchants: 'Top merchants',
      recurring: 'Recurring charges',
      largest: 'Largest expenses',
      accounts: 'Accounts & net worth',
    },
    pace: {
      actual: 'This month',
      typical: 'Typical month',
      budget: 'Budget',
      projection: 'Projection',
      day: (day: number) => `Day ${day}`,
    },
    trend: { income: 'Income', spending: 'Spending', saved: 'Saved' },
    status: {
      over: 'Over budget',
      near: 'Nearly used',
      ahead: 'Spending fast',
      ok: 'On track',
      unbudgeted: 'Not budgeted',
      idle: 'No spending',
    },
    recurring: {
      charged: 'Charged',
      price_changed: 'Price changed',
      upcoming: 'Due',
      missing: 'Not charged yet',
      new: 'New',
      usualDay: (day: number) => `usually day ${day}`,
    },
    table: {
      show: 'Table',
      hide: 'Chart',
      day: 'Day',
      category: 'Category',
      month: 'Month',
      spent: 'Spent',
      reference: 'Budget',
      remaining: 'Left',
      share: 'Share',
    },
    left: (amount: string) => `${amount} left`,
    over: (amount: string) => `${amount} over`,
    lastMonth: (amount: string) => `last month ${amount}`,
    count: (n: number) => (n === 1 ? '1 payment' : `${n} payments`),
    uncategorised: 'Uncategorised',
    groupFigures: (spent: string, reference: string) => `${spent} of ${reference} budgeted`,
    groupFiguresAverage: (spent: string, reference: string) => `${spent} of ${reference} average`,
    discrepancy: (names: string) =>
      `These categories add up differently here than in Actual, so their figures follow Actual: ${names}. Please tell us, this is a bug.`,
    envelope: {
      toBudget: 'To budget',
      assigned: 'Assigned this month',
      carriedIn: 'Carried in from last month',
      available: 'Left in the envelopes',
      overspent: (n: number) =>
        n === 1 ? '1 envelope is overspent' : `${n} envelopes are overspent`,
      carried: (amount: string) => `${amount} carried in`,
      moved: (amount: string) => `${amount} moved`,
    },
    moves: {
      toBudget: 'To budget',
      overbudgeted: 'Overbudgeted',
      unknown: (name: string) => `${name} (no longer a category)`,
      none: 'No money has been moved between envelopes this month.',
      source:
        'From the lines Actual adds to the month’s budget note when Transfer or Cover overspending is used. Typing a new amount into a category leaves no such line.',
      net: 'Net per category',
    },
    uncategorisedNote: 'Not counted in income or spending until it has a category',
    other: 'Other',
    total: 'Total',
    noInsights: 'Nothing unusual so far this month.',
    noSpending: 'No spending yet this month.',
    netWorth: 'Net worth',
    offBudget: 'off-budget',
    showMore: 'Show 12-month views',
    showLess: 'Hide 12-month views',
    print: 'Print',
    printTitle: (month: string) => `Monthly report · ${month}`,
    asOf: (date: string) => `As of ${date}`,
    printed: (date: string) => `Printed on ${date}`,
    mode: {
      running: (day: number, total: number) => `Month to date · day ${day} of ${total}`,
      closed: 'Closed month',
    },
    budgetStatus: {
      title: 'Budget status',
      spentOf: (amount: string) => `spent of ${amount} budgeted`,
      spentOfAverage: (amount: string) => `spent of ${amount}, your average month`,
      planByToday: 'Plan by today',
      verdict: {
        on_plan: 'On plan',
        ahead: 'Ahead of plan',
        under: 'Under plan',
        over: 'Over budget',
        no_budget: 'No budget',
      },
      vsPlanMore: (amount: string) => `${amount} more than the plan by today`,
      vsPlanLess: (amount: string) => `${amount} less than the plan by today`,
      left: 'Left to spend',
      perDay: (amount: string, days: number) =>
        days === 1 ? `${amount} for the last day` : `${amount} a day for ${days} days`,
      overBy: 'Over the budget by',
      projected: 'Heading for',
      projectedOver: (amount: string) => `${amount} over the budget`,
      projectedUnder: (amount: string) => `${amount} under the budget`,
      finishedUnder: 'Finished under the budget by',
      savingsRate: 'Savings rate',
      noRate: 'no income yet',
    },
    kpi: {
      income: 'Income',
      spending: 'Spending',
      net: 'Saved',
      vsLastMonth: 'vs last month',
      vsSameDay: 'vs same day last month',
      vsAverage: 'vs average',
    },
    staleAccounts: (n: number) =>
      n === 1 ? '1 account may be missing statements' : `${n} accounts may be missing statements`,
    col: {
      category: 'Category',
      budgeted: 'Budgeted',
      carriedIn: 'Carried in',
      assigned: 'Assigned',
      average: 'Average',
      spent: 'Spent',
      left: 'Left',
      progress: 'Progress',
      status: 'Status',
      trend: '12 months',
      payee: 'Payee',
      total: 'Total',
      lastMonth: 'Last month',
      date: 'Date',
      amount: 'Amount',
      usual: 'Usual',
      thisMonth: 'This month',
      account: 'Account',
      start: 'Start of month',
      end: 'Now',
      change: 'Change',
      month: 'Month',
    },
    byGroup: 'By group',
    checkin: {
      title: 'Our notes',
      start: 'Start check-in',
      startHint:
        'Starting one keeps a note of what you see today, so the next check-in can mark what is new.',
      pending: 'Still open from last time',
      carried: 'carried over',
      decisions: 'Decisions',
      noDecisions: 'No decisions yet.',
      decisionPlaceholder: 'What did you agree to do?',
      add: 'Add',
      remove: (text: string) => `Remove “${text}”`,
      notes: 'Notes',
      notesPlaceholder: 'What stood out, and what you talked about',
      saving: 'Saving…',
      saved: 'Saved',
      saveFailed: 'Could not save. Try again.',
      markReviewed: 'Mark as reviewed',
      reviewedOn: (date: string) => `Reviewed together on ${date}`,
      reopen: 'Reopen',
      held: (date: string) => `Check-in of ${date}`,
      earlier: 'Earlier this month',
      none: 'No check-in yet this month.',
      open: 'not reviewed',
    },
    fresh: {
      badge: 'New',
      since: (date: string, count: number) =>
        count === 0
          ? `Nothing new since the check-in on ${date}`
          : count === 1
            ? `1 new transaction since the check-in on ${date}`
            : `${count} new transactions since the check-in on ${date}`,
      title: (date: string) => `New since ${date}`,
      onlyNew: 'Only what is new',
      noneNew: 'Nothing new here since the last check-in.',
    },
    insight: {
      category_over: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} is ${f.money(num(p.over))} over budget (${f.money(num(p.spent))} of ${f.money(num(p.reference))}).`,
      category_near: (p: InsightParams) =>
        `${str(p.category)} has used ${num(p.share)}% of its budget with ${num(p.daysLeft)} days to go.`,
      category_above_average: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} is ${num(p.share)}% above what you usually spend by now (${f.money(num(p.spent))} vs ${f.money(num(p.average))}).`,
      spending_above_average: (p: InsightParams, f: InsightFormat) =>
        num(p.closed) === 1
          ? `Spending this month, ${f.money(num(p.projected))}, was above your ${f.money(num(p.average))} average.`
          : `At this pace the month ends around ${f.money(num(p.projected))}, above your ${f.money(num(p.average))} average.`,
      recurring_new: (p: InsightParams, f: InsightFormat) =>
        `New recurring charge: ${str(p.payee)}, ${f.money(num(p.amount))} a month.`,
      recurring_price_changed: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} went from ${f.money(num(p.from))} to ${f.money(num(p.to))}.`,
      recurring_missing: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} (${f.money(num(p.amount))}) usually charges around day ${num(p.usualDay)} and has not yet.`,
      large_transaction: (p: InsightParams, f: InsightFormat) =>
        `${f.money(num(p.amount))} at ${str(p.payee)} on ${f.date(str(p.date))}: about ${num(p.multiple)}× a typical ${str(p.category) || 'expense'}.`,
      income_down: (p: InsightParams, f: InsightFormat) =>
        `Income was ${num(p.share)}% below average (${f.money(num(p.income))} vs ${f.money(num(p.average))}).`,
      uncategorised: (p: InsightParams, f: InsightFormat) =>
        num(p.count) === 1
          ? `1 transaction (${f.money(num(p.amount))}) has no category yet. Sort it in Actual so the totals are complete.`
          : `${num(p.count)} transactions (${f.money(num(p.amount))}) have no category yet. Sort them in Actual so the totals are complete.`,
      best_savings_rate: (p: InsightParams) =>
        `Best savings rate in ${num(p.months)} months: ${num(p.share)}%.`,
      under_budget: (p: InsightParams, f: InsightFormat) =>
        `You finished the month ${f.money(num(p.saved))} under budget.`,
    },
  },
};

export type Messages = typeof en;
