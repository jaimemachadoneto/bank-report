import type { Checkin, CheckinDecision, CheckinList } from '@bank-report/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { formatDate } from '../../lib/format.js';
import { useI18n } from '../../lib/i18n/index.js';
import { addDecision, splitCheckins } from '../../lib/report-view.js';
import { cn } from '../../lib/utils.js';
import { Button } from '../primitives.js';
import { Badge } from '../ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card.js';

type Patch = { notes?: string; decisions?: readonly CheckinDecision[]; reviewed?: boolean };

/**
 * Our notes: the check-in of the report's day, with its decisions and notes,
 * and the month's earlier check-ins as a record. On paper it prints what was
 * written, without the controls.
 */
export function CheckinPanel({
  month,
  day,
  list,
  onStart,
  starting,
}: {
  month: string;
  day: string;
  list: CheckinList | undefined;
  onStart: () => void;
  starting: boolean;
}) {
  const { t } = useI18n();
  const tc = t.report.checkin;
  const date = (iso: string) => formatDate(iso, t.locale);
  const { current, earlier } = splitCheckins(list?.checkins ?? [], day);

  return (
    <Card className="print-block">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>{tc.title}</CardTitle>
          <CardDescription>
            {current ? tc.held(date(current.heldOn)) : tc.startHint}
          </CardDescription>
        </div>
        {(list?.checkins.length ?? 0) > 0 && (
          <ol className="flex flex-wrap gap-1.5" aria-label={tc.earlier}>
            {list!.checkins.map((c) => (
              <li key={c.id}>
                <Badge variant={c.reviewedAt ? 'success' : 'neutral'}>
                  {date(c.heldOn)}
                  {!c.reviewedAt && <span className="sr-only"> · {tc.open}</span>}
                </Badge>
              </li>
            ))}
          </ol>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {current ? (
          <CurrentCheckin key={current.id} checkin={current} month={month} />
        ) : (
          <div className="space-y-4">
            {(list?.pending.length ?? 0) > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium text-muted-foreground">{tc.pending}</h4>
                <ul className="space-y-1 text-sm">
                  {list!.pending.map((d) => (
                    <li key={d.id} className="flex items-center gap-2">
                      <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                      {d.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {earlier.length === 0 && (list?.pending.length ?? 0) === 0 && (
              <p className="text-sm text-muted-foreground">{tc.none}</p>
            )}
            <Button
              variant="secondary"
              onClick={onStart}
              disabled={starting || list === undefined}
              className="print:hidden"
            >
              {tc.start}
            </Button>
          </div>
        )}

        {earlier.length > 0 && (
          <div className="space-y-3 border-t pt-4">
            <h4 className="text-xs font-medium text-muted-foreground">{tc.earlier}</h4>
            {earlier.map((c) => (
              <PastCheckin key={c.id} checkin={c} date={date} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CurrentCheckin({ checkin, month }: { checkin: Checkin; month: string }) {
  const { t } = useI18n();
  const tc = t.report.checkin;
  const queryClient = useQueryClient();
  // What is on screen is the truth while the panel is open: each change shows
  // at once and is saved behind it, one save at a time and in order, so a
  // quick tick after an add can never be overwritten by an older reply.
  const [decisions, setLocalDecisions] = useState<readonly CheckinDecision[]>(checkin.decisions);
  const [notes, setNotes] = useState(checkin.notes);
  const [savedNotes, setSavedNotes] = useState(checkin.notes);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  const save = useMutation({
    mutationFn: (patch: Patch) => api.updateCheckin(checkin.id, patch),
    scope: { id: `checkin-${checkin.id}` },
    onMutate: () => setState('saving'),
    onSuccess: (updated) => {
      setState('saved');
      queryClient.setQueryData<CheckinList>(['checkins', month], (old) =>
        old
          ? { ...old, checkins: old.checkins.map((c) => (c.id === updated.id ? updated : c)) }
          : old,
      );
    },
    onError: () => setState('failed'),
  });

  const setDecisions = (next: readonly CheckinDecision[]) => {
    setLocalDecisions(next);
    save.mutate({ decisions: next });
  };
  const saveNotes = () => {
    if (notes === savedNotes) return;
    setSavedNotes(notes);
    save.mutate({ notes });
  };

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    const next = addDecision(decisions, draft);
    if (next === decisions) return;
    setDraft('');
    setDecisions(next);
  };

  return (
    <div className="grid gap-6 md:grid-cols-2 print:grid-cols-2">
      <section className="space-y-3">
        <h4 className="text-xs font-medium text-muted-foreground">{tc.decisions}</h4>
        {decisions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tc.noDecisions}</p>
        ) : (
          <ul className="space-y-1">
            {decisions.map((d) => (
              <li key={d.id} className="group flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={d.done}
                  onChange={() =>
                    setDecisions(
                      decisions.map((x) => (x.id === d.id ? { ...x, done: !x.done } : x)),
                    )
                  }
                  className="mt-0.5 size-4 shrink-0 accent-foreground"
                  aria-label={d.text}
                />
                <span className={cn('flex-1', d.done && 'text-muted-foreground line-through')}>
                  {d.text}
                  {d.carriedFrom !== null && (
                    <span className="ml-2 text-xs text-muted-foreground no-underline">
                      {tc.carried}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setDecisions(decisions.filter((x) => x.id !== d.id))}
                  className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-accent hover:text-foreground hover:opacity-100 focus-visible:opacity-100 print:hidden"
                  aria-label={tc.remove(d.text)}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={onAdd} className="flex gap-2 print:hidden">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={tc.decisionPlaceholder}
            aria-label={tc.decisionPlaceholder}
            maxLength={500}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-sm placeholder:text-muted-foreground"
          />
          <Button type="submit" variant="secondary" disabled={draft.trim() === ''}>
            {tc.add}
          </Button>
        </form>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <label
            htmlFor={`notes-${checkin.id}`}
            className="text-xs font-medium text-muted-foreground"
          >
            {tc.notes}
          </label>
          <span className="text-xs text-muted-foreground print:hidden" aria-live="polite">
            {state === 'saving'
              ? tc.saving
              : state === 'saved'
                ? tc.saved
                : state === 'failed'
                  ? tc.saveFailed
                  : ''}
          </span>
        </div>
        <textarea
          id={`notes-${checkin.id}`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={saveNotes}
          placeholder={tc.notesPlaceholder}
          rows={5}
          maxLength={20000}
          className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-2 text-sm placeholder:text-muted-foreground print:hidden"
        />
        <p className="hidden whitespace-pre-wrap text-sm print:block">{notes}</p>

        <div className="flex flex-wrap items-center gap-3 print:hidden">
          {checkin.reviewedAt ? (
            <>
              <span className="flex items-center gap-1.5 text-sm">
                <CircleCheck className="size-4 text-success" aria-hidden />
                {tc.reviewedOn(formatDate(checkin.reviewedAt.slice(0, 10), t.locale))}
              </span>
              <Button variant="ghost" size="sm" onClick={() => save.mutate({ reviewed: false })}>
                {tc.reopen}
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setSavedNotes(notes);
                save.mutate({ notes, reviewed: true });
              }}
            >
              {tc.markReviewed}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}

function PastCheckin({ checkin, date }: { checkin: Checkin; date: (iso: string) => string }) {
  const { t } = useI18n();
  const tc = t.report.checkin;
  return (
    <div className="rounded-md border p-3 text-sm">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{tc.held(date(checkin.heldOn))}</span>
        <Badge variant={checkin.reviewedAt ? 'success' : 'neutral'}>
          {checkin.reviewedAt ? tc.reviewedOn(date(checkin.reviewedAt.slice(0, 10))) : tc.open}
        </Badge>
      </div>
      {checkin.decisions.length > 0 && (
        <ul className="mb-1.5 space-y-0.5">
          {checkin.decisions.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <span
                aria-hidden
                className={cn('size-1.5 rounded-full', d.done ? 'bg-success' : 'bg-warning')}
              />
              <span className={cn(d.done && 'text-muted-foreground line-through')}>{d.text}</span>
            </li>
          ))}
        </ul>
      )}
      {checkin.notes && (
        <p className="whitespace-pre-wrap text-muted-foreground">{checkin.notes}</p>
      )}
    </div>
  );
}
