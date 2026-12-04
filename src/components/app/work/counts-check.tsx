"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { logWork } from "@/app/actions/outreach";
import type { EndOfDayPage } from "@/lib/accountability/data";
import { ListingsReviewedButton } from "@/components/app/work/listings-reviewed";
import { LogCallDrawer, type LogKind } from "@/components/app/work/log-call-drawer";
import { RowButton, WorkCard } from "@/components/app/work/ui";
import { cn } from "@/lib/utils";

/**
 * "Check today's counts" on End of day (Bram, 2026-12-03; claude/2026-12-03-report-counts-release-1-build-plan.md): the
 * report's six day counts, each with the lines behind it and a link to the window that records what is missing (no explanation under the title: Bram, 2026-12-04), and
 * under them the open deals, jobs and leads with nothing recorded today, each with a tick and one optional line, saved
 * through Log work (so it is on the record's timeline and counts under Worked today on the pipeline card). A number is
 * never typed over: what is added here is a record, saved once. "Counts are right" folds the card for the day (kept in
 * this browser); it is never needed before Approve and send.
 */

type Check = NonNullable<EndOfDayPage["countCheck"]>;

const LINK = "text-left text-[12.5px] font-medium text-primary-strong hover:underline";
const INPUT = "h-8 w-full min-w-0 rounded-[7px] border border-input bg-white px-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
/** Lines shown under a number before "and N more". */
const LINES = 3;
/** Records shown in the list before "Show all". */
const QUIET = 5;
const EMPTY: Record<string, string> = {
  "Listings reviewed": "Not entered yet.",
  "Deals added": "No listing was marked Interested today.",
  "Deals moved": "No deal changed stage today.",
  "Brokers contacted": "No email, call or meeting with a broker is recorded today.",
  "Calls and meetings": "No call or meeting is recorded today.",
  "Network outreach": "No email, call or meeting with anyone else is recorded today.",
};
const NOUN: Record<string, string> = { Acquisition: "deal", "Job search": "job", Consulting: "lead" };

// The fold is a convenience kept in this browser (and for this visit when the browser has no storage).
const kept = new Map<string, boolean>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
function isFolded(key: string): boolean {
  const k = kept.get(key);
  if (k !== undefined) return k;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function CountsCheckCard({ day, tz, check }: { day: string; tz: string; check: Check }) {
  const router = useRouter();
  const key = `eod-counts-ok:${day}`;
  const folded = useSyncExternalStore(subscribe, () => isFolded(key), () => false);
  const [log, setLog] = useState<LogKind | null>(null);
  const fold = (on: boolean) => {
    kept.set(key, on);
    try {
      if (on) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
    } catch {
      /* the card still folds for this visit */
    }
    for (const f of listeners) f();
  };
  const reviewed = check.counts.find((c) => c.label === "Listings reviewed")?.value ?? 0;
  const logLinks = (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      <button type="button" className={LINK} onClick={() => setLog("call")} data-testid="count-log-call">
        + Log a call
      </button>
      <button type="button" className={LINK} onClick={() => setLog("meeting")} data-testid="count-log-meeting">
        + Log a meeting
      </button>
    </span>
  );
  const action: Record<string, React.ReactNode> = {
    "Listings reviewed": (
      <ListingsReviewedButton day={day} className={LINK} testId="count-reviewed">
        {reviewed ? "Edit listings reviewed" : "Enter listings reviewed"}
      </ListingsReviewedButton>
    ),
    "Deals added": (
      <Link href="/work/listings" className={LINK}>
        Open Screen listings
      </Link>
    ),
    "Deals moved": (
      <Link href="/work/deals" className={LINK}>
        Open Deals
      </Link>
    ),
    "Brokers contacted": logLinks,
    "Calls and meetings": logLinks,
    "Network outreach": logLinks,
  };
  return (
    <WorkCard
      id="eod-counts"
      title="Check today's counts"
      actions={
        folded ? (
          <RowButton onClick={() => fold(false)} data-testid="counts-open">
            Show
          </RowButton>
        ) : (
          <RowButton onClick={() => fold(true)} data-testid="counts-ok">
            Counts are right
          </RowButton>
        )
      }
      testId="counts-check"
    >
      {folded ? (
        <p className="px-[22px] pt-1 pb-4 text-[13px] text-muted-foreground" data-testid="counts-folded">
          Checked: {check.counts.map((c) => `${c.label} ${c.value}`).join(" · ")}
        </p>
      ) : (
        <div className="px-[22px] pt-3 pb-4">
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-3">
            {check.counts.map((c) => (
              <div key={c.label} className="flex min-w-0 flex-col rounded-[10px] border border-border bg-white px-4 pt-3 pb-3" data-testid="count-tile" data-label={c.label}>
                <div className="truncate text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">{c.label}</div>
                <div className={cn("tabular mt-1 text-[24px] leading-8 font-semibold", c.value ? "text-heading" : "text-slate-400")} data-testid="count-value">
                  {c.value}
                </div>
                <ul className="mt-1 mb-2 flex-1 min-[480px]:min-h-[57px] text-[12.5px] leading-[19px] text-slate-600" data-testid="count-lines">
                  {c.lines.length ? (
                    <>
                      {c.lines.slice(0, LINES).map((l, n) => (
                        <li key={n} className="truncate" title={l}>
                          {l}
                        </li>
                      ))}
                      {c.lines.length > LINES ? <li className="text-muted-foreground">and {c.lines.length - LINES} more</li> : null}
                    </>
                  ) : (
                    <li className="text-muted-foreground">{c.value ? "Entered by hand." : EMPTY[c.label]}</li>
                  )}
                </ul>
                <div className="mt-auto">{action[c.label]}</div>
              </div>
            ))}
          </div>
          {check.isToday && check.quiet.length ? <QuietList key={check.quiet.map((q) => q.id).join(",")} quiet={check.quiet} onSaved={() => router.refresh()} /> : null}
        </div>
      )}
      {log ? (
        <LogCallDrawer
          key={log}
          kind={log}
          target={{ contactId: null, dealId: null, who: "", from: "From End of day", currentDate: null }}
          today={day}
          tz={tz}
          open
          onOpenChange={(o) => {
            if (!o) setLog(null);
          }}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </WorkCard>
  );
}

/** The open deals, jobs and leads with nothing recorded today: a tick and one optional line each, saved as Log work. */
function QuietList({ quiet, onSaved }: { quiet: Check["quiet"]; onSaved: () => void }) {
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [text, setText] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const picked = quiet.filter((q) => on[q.id]);
  const shown = all ? quiet : quiet.slice(0, QUIET);
  const save = () =>
    start(async () => {
      setError(null);
      let saved = 0;
      for (const q of picked) {
        const r = await logWork({ text: (text[q.id] ?? "").trim() || `Worked on the ${NOUN[q.track] ?? "record"}`, minutes: null, dealId: q.id });
        if (!r.ok) {
          setError(`${q.name}: ${r.error}`);
          break;
        }
        saved++;
      }
      if (saved) onSaved();
    });
  return (
    <div className="mt-4 border-t border-slate-100 pt-3" data-testid="quiet-list">
      <h3 className="text-[13.5px] font-semibold text-heading">Nothing recorded today on these</h3>
      <p className="mt-0.5 mb-1 text-[12.5px] leading-[19px] text-muted-foreground">Tick what you worked on outside the app (a model, reading a CIM, a phone call). Each tick is saved as work on that record&apos;s timeline and counts under Worked today.</p>
      {shown.map((q) => (
        <div key={q.id} className="grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-slate-100 py-2 first:border-t-0 sm:grid-cols-[20px_minmax(0,1fr)_128px_minmax(0,1.2fr)]" data-testid="quiet-row" data-id={q.id}>
          <input id={`quiet-${q.id}`} type="checkbox" checked={!!on[q.id]} onChange={(e) => setOn((m) => ({ ...m, [q.id]: e.target.checked }))} className="size-4 accent-[var(--primary-strong)]" />
          <label htmlFor={`quiet-${q.id}`} className="min-w-0 truncate text-[13px] font-medium text-slate-900" title={q.name}>
            {q.name}
          </label>
          <span className="col-start-2 truncate text-[12.5px] text-muted-foreground sm:col-start-auto" title={q.stage ?? q.track}>
            {q.stage ?? q.track}
          </span>
          <input
            type="text"
            value={text[q.id] ?? ""}
            maxLength={200}
            onChange={(e) => {
              const v = e.target.value;
              setText((m) => ({ ...m, [q.id]: v }));
              if (v.trim()) setOn((m) => ({ ...m, [q.id]: true }));
            }}
            placeholder="What did you do? (optional)"
            aria-label={`What you did on ${q.name}`}
            className={cn(INPUT, "col-start-2 sm:col-start-auto")}
            data-testid="quiet-text"
          />
        </div>
      ))}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className="text-[12.5px] text-muted-foreground">
          {quiet.length > QUIET && !all ? (
            <>
              {quiet.length - QUIET} more.{" "}
              <button type="button" className={LINK} onClick={() => setAll(true)} data-testid="quiet-all">
                Show all
              </button>
            </>
          ) : null}
          {error ? (
            <span className="text-status-missed" role="alert">
              {" "}
              {error}
            </span>
          ) : null}
        </span>
        <RowButton tone="primary" onClick={save} disabled={pending || !picked.length} className="h-9 px-3.5 text-[13px]" data-testid="quiet-save">
          {pending ? "Saving..." : picked.length ? `Save as work on ${picked.length}` : "Save as work"}
        </RowButton>
      </div>
    </div>
  );
}
