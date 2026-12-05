"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { applySectionToPartners, saveReportChoices, saveReportNote, saveSectionEdit, saveTodayLine } from "@/app/actions/accountability";
import type { PartnerCopy } from "@/lib/accountability/data";
import { daysLabel } from "@/lib/accountability/partners";
import { closingHtml, greetingHtml, headerHtml, isLayoutH, noteHtml, sectionBodyHtml, workedHtml, workedPipelineHtml } from "@/lib/accountability/report-email";
import { NOW_MAX } from "@/lib/accountability/report-drafts";
import { OpeningEditor } from "@/components/app/work/opening-editor";
import { buildSections, NOTE_MAX, TOP_N, type BuiltSection, type ReportChoices, type ReportNotes, type SectionKey } from "@/lib/accountability/report-sections";
import { personHref } from "@/lib/work/people";
import { CenteredWindow } from "@/components/app/window";
import { cn } from "@/lib/utils";

/**
 * The report window on End of day (Push B edits, 2026-11-03): a large centered window (820px, 64px sides) with the
 * email exactly as it will be sent, one tab per partner when two are due. Each section has an include box (ticked
 * from that partner's standing sections), Change (which items the section shows today; for Top 3 deals, which 3
 * deals), and Edit (rewrite the section's text for today; "Use the app's text" undoes it). Tomorrow's line has Edit
 * only. Every choice applies to today's report only and is saved with the day's End of day row for that partner; the
 * sent email is built from the same choices (src/lib/accountability/report-sections.ts).
 */
/** The partner checkbox (fix list item 1, 2026-11-06), on the report card and in this window: cobalt when ticked. */
export const PARTNER_BOX = "h-4 w-4 shrink-0 cursor-pointer rounded-[4px] accent-primary-strong disabled:cursor-default disabled:opacity-60";

/**
 * Text typed in a + Note box or an Edit box and not saved yet (Bram, 2026-11-06). Leaving the window (Close, the close
 * mark, Escape, a click outside, another partner's tab, a link inside) or Approve and send first asks: Save, Discard
 * (Send without it), or Keep editing. Reloading or closing the browser tab gets the browser's own "Leave site?" question.
 */
export type Unsaved = { items: { kind: "note" | "edit" | "line"; title: string }[]; save: () => Promise<boolean>; discard: () => void };
type LeaveTo = { to: "close" } | { to: "tab"; id: string; name: string } | { to: "link"; href: string } | { to: "send"; btn: HTMLButtonElement };

function unsavedLine(items: Unsaved["items"]): string {
  const parts = items.map((i) => (i.kind === "note" ? `note in the ${i.title} section` : i.kind === "line" ? `Today line for ${i.title}` : `edit to the ${i.title} section`));
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and your ${parts[parts.length - 1]}`;
  return `Your ${joined} ${parts.length === 1 ? "is" : "are"} not saved.`;
}

function unsavedHint(to: LeaveTo, many: boolean): string {
  const it = many ? "them" : "it";
  if (to.to === "send") return `Save ${it} so ${many ? "they go" : "it goes"} out with the report, or send the report without ${it}.`;
  if (to.to === "tab") return `Save ${it} before you switch to ${to.name}'s copy, or discard ${it}.`;
  if (to.to === "link") return `Save ${it} before you leave the window, or discard ${it}.`;
  return `Save ${it} before the window closes, or discard ${it}.`;
}

export type PastReview = { key: string; copy: PartnerCopy | null; html: string | null; notes: ReportNotes; onNotes: (n: ReportNotes) => void; onChoices: (c: ReportChoices) => void; to: React.ReactNode; loading: string | null };

export function ReportWindow({ open, onOpenChange, day, copies, skipped, onPartner, sel, onSel, title, sub, footerNote, sendButton, startEditing, resetKey = 0, alsoTo, top, general, past, localDirty = false, stale }: {
  /** "Also send to" (Bram, 2026-11-08): more people for today's send, under the partner boxes; absent once the day is closed. */
  alsoTo?: React.ReactNode;
  /** One report window (Bram, 2026-11-08): which report and the note under the greeting, above everything else. */
  top?: React.ReactNode;
  /** The copy reviewed when no partner gets the report today (sent only to the people under Also send to). */
  general?: PartnerCopy | null;
  /** An earlier day: who gets it and its review, for that send only (nothing is saved to the day). */
  past?: PastReview | null;
  /** Something chosen or typed in the window that is not kept (Close asks "Discard your changes to this report?"). */
  localDirty?: boolean;
  /** The line on a section whose Edit or note was saved before today's last send (null when it was not). */
  stale?: (copyId: string, section: SectionKey, kind: "edit" | "note") => string | null;
  /** Fix list item 1 (2026-11-06): the partners unticked for today, the same set as the report card's checkboxes. */
  skipped?: ReadonlySet<string>;
  /** Ticks or unticks a partner for today; null once the day is closed. */
  onPartner?: ((id: string, on: boolean) => void) | null;
  /** Bumped when the choices were set from outside the window (the short version), so the window reads them again. */
  resetKey?: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  day: string;
  copies: PartnerCopy[];
  sel: string | null;
  onSel: (id: string) => void;
  title: string;
  sub: string;
  /** The gap line ("1 reason still needed. Gaps go out as ..."), or the send check. */
  footerNote: React.ReactNode;
  /** Approve and send (absent once the day is closed). */
  sendButton: React.ReactNode;
  /** Opened from Edit on the card: the first section opens for editing. */
  startEditing?: boolean;
}) {
  const copy = copies.find((c) => c.partner.id === sel) ?? copies[0] ?? null;
  const router = useRouter();
  const unsaved = useRef<Unsaved | null>(null);
  const passSend = useRef(false);
  const [warn, setWarn] = useState<{ to: LeaveTo; items: Unsaved["items"] } | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = (to: LeaveTo) => {
    const u = unsaved.current;
    if (!u) return false;
    setWarn({ to, items: u.items });
    return true;
  };
  const go = (to: LeaveTo) => {
    setWarn(null);
    if (to.to === "close") onOpenChange(false);
    else if (to.to === "tab") onSel(to.id);
    else if (to.to === "link") router.push(to.href);
    else {
      passSend.current = true;
      to.btn.click();
      passSend.current = false;
    }
  };
  const saveThenGo = async () => {
    if (!warn || busy) return;
    const to = warn.to;
    setBusy(true);
    const ok = (await unsaved.current?.save()) ?? true;
    setBusy(false);
    if (ok) go(to);
    else setWarn(null);
  };
  const discardThenGo = () => {
    if (!warn || busy) return;
    unsaved.current?.discard();
    go(warn.to);
  };
  const [discardAsk, setDiscardAsk] = useState(false);
  const openChange = (o: boolean) => {
    if (o) return onOpenChange(true);
    if (busy) return;
    // Escape or a click outside while the question shows: back to the box.
    if (warn) return setWarn(null);
    if (discardAsk) return setDiscardAsk(false);
    if (ask({ to: "close" })) return;
    // One report window (2026-11-08): people chosen, a note under the greeting, or an earlier day's changes are not kept.
    if (localDirty) return setDiscardAsk(true);
    onOpenChange(false);
  };
  useEffect(() => {
    if (!open) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!unsaved.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [open]);
  const sending = warn?.to.to === "send";
  const many = (warn?.items.length ?? 0) > 1;
  // Today's notes, shared by every tab: read again whenever the page brings back different ones from the server.
  const serverNotes = (copies.find((c) => !c.sentAt) ?? copies[0])?.report.notes ?? {};
  const serverKey = JSON.stringify(serverNotes);
  const [seenKey, setSeenKey] = useState(serverKey);
  const [notes, setNotes] = useState<ReportNotes>(serverNotes);
  if (seenKey !== serverKey) {
    setSeenKey(serverKey);
    setNotes(serverNotes);
  }
  return (
    <CenteredWindow
      open={open}
      onOpenChange={openChange}
      title={title}
      sub={sub}
      size="report"
      testId="report-window"
      overlay={
        discardAsk && !warn ? (
          <div role="alertdialog" aria-labelledby="discard-title" className="w-full max-w-[440px] rounded-[12px] border border-rule bg-white p-5 shadow-[0_12px_40px_rgba(15,23,42,0.18)]" data-testid="discard-warning">
            <p id="discard-title" className="text-[15px] font-semibold text-heading">
              Discard your changes to this report?
            </p>
            <p className="mt-1.5 text-[13px] leading-[1.5] text-muted-foreground">The people you added, your note under the greeting and any changes to an earlier day&apos;s report are not kept when the window closes.</p>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setDiscardAsk(false)} autoFocus className="inline-flex h-8 items-center rounded-[7px] px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-100" data-testid="discard-keep">
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setDiscardAsk(false);
                  onOpenChange(false);
                }}
                className="inline-flex h-8 items-center rounded-[7px] border border-status-missed bg-white px-3 text-[13px] font-medium text-status-missed hover:bg-status-missed-bg"
                data-testid="discard-yes"
              >
                Discard
              </button>
            </div>
          </div>
        ) : warn ? (
          <div role="alertdialog" aria-labelledby="unsaved-title" aria-describedby="unsaved-hint" className="w-full max-w-[440px] rounded-[12px] border border-rule bg-white p-5 shadow-[0_12px_40px_rgba(15,23,42,0.18)]" data-testid="unsaved-warning" data-to={warn.to.to}>
            <p id="unsaved-title" className="text-[15px] font-semibold text-heading" data-testid="unsaved-line">
              {unsavedLine(warn.items)}
            </p>
            <p id="unsaved-hint" className="mt-1.5 text-[13px] leading-[1.5] text-muted-foreground">
              {unsavedHint(warn.to, many)}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setWarn(null)} disabled={busy} className="inline-flex h-8 items-center rounded-[7px] px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50" data-testid="unsaved-keep">
                Keep editing
              </button>
              <button type="button" onClick={discardThenGo} disabled={busy} className="inline-flex h-8 items-center rounded-[7px] border border-input bg-white px-3 text-[13px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50" data-testid="unsaved-discard">
                {sending ? "Send without it" : "Discard"}
              </button>
              <button type="button" onClick={saveThenGo} disabled={busy} autoFocus className="inline-flex h-8 items-center rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[13px] font-medium text-white hover:bg-primary-solid-hover disabled:opacity-50" data-testid="unsaved-save">
                {busy ? "Saving…" : sending ? "Save and send" : "Save"}
              </button>
            </div>
          </div>
        ) : null
      }
      footer={
        <>
          <span className="min-w-0 flex-1 basis-full text-[12.5px] text-muted-foreground min-[701px]:basis-[260px]" data-testid="report-window-note">
            {footerNote}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => openChange(false)} className="inline-flex h-8 items-center rounded-[7px] border border-input bg-white px-3 text-[13px] font-medium text-slate-800 hover:bg-slate-50" data-testid="report-window-close">
              Close
            </button>
            <span
              className="contents"
              onClickCapture={(e) => {
                if (passSend.current) return;
                const btn = (e.target as HTMLElement).closest("button");
                if (btn && !btn.disabled && ask({ to: "send", btn })) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
            >
              {sendButton}
            </span>
          </span>
        </>
      }
    >
      <div
        onClickCapture={(e) => {
          // A link inside the window (the partner's page) with text not saved: ask first.
          const a = (e.target as HTMLElement).closest("a[href]");
          const href = a?.getAttribute("href");
          if (href && ask({ to: "link", href })) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
      {top ?? null}
      {past ? (
        <>
          {past.to}
          {past.loading ? (
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground">{past.loading}</p>
          ) : past.copy ? (
            <CopyReview
              key={past.key}
              day={day}
              copy={past.copy}
              startEditing={false}
              notes={past.notes}
              onNotes={past.onNotes}
              unsavedRef={unsaved}
              local={{ onChoices: past.onChoices }}
              meta={
                <p className="mb-2.5 text-[12.5px] leading-[1.5] text-muted-foreground" data-testid="report-meta">
                  An earlier day&apos;s report, as it was then. Untick a section, show or hide items, Edit or + Note: everything here goes out with this send only, and that day stays as it is.
                </p>
              }
            />
          ) : past.html ? (
            <div data-testid="report-preview">
              <p className="mb-2 text-[12.5px] text-muted-foreground">This day was kept only as the email that went out, so it is sent as it was, with your note above it.</p>
              <div className="report-preview report-window report-sent min-w-0 overflow-x-auto text-[13px] text-slate-900" dangerouslySetInnerHTML={{ __html: past.html }} />
            </div>
          ) : null}
        </>
      ) : (
      <>
      {copies.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-slate-700" data-testid="report-send-to">
          <span className="label-caps figure-label">Send to</span>
          {copies.map((c) => {
            const on = !skipped?.has(c.partner.id);
            return (
              <label key={c.partner.id} className={cn("inline-flex items-center gap-2", onPartner && !c.sentAt ? "cursor-pointer" : "cursor-default", !on && "text-slate-400")} data-testid="report-send-to-partner" data-partner={c.partner.first} data-on={on ? "1" : "0"}>
                <input type="checkbox" checked={on} disabled={!onPartner || !!c.sentAt} onChange={(e) => onPartner?.(c.partner.id, e.target.checked)} className={PARTNER_BOX} data-testid="report-send-to-check" />
                {c.partner.name}
                {c.sentAt ? <span className="text-muted-foreground">(sent {c.sentTime})</span> : !on ? <span>(skipped today)</span> : null}
              </label>
            );
          })}
        </div>
      ) : null}
      {alsoTo ?? null}
      {copies.length > 1 ? (
        <div className="mb-4 flex gap-1 overflow-x-auto border-b border-border" role="tablist" data-testid="report-tabs">
          {copies.map((c) => (
            <button key={c.partner.id} type="button" role="tab" aria-selected={c.partner.id === copy?.partner.id} onClick={() => c.partner.id === copy?.partner.id || ask({ to: "tab", id: c.partner.id, name: c.partner.first }) || onSel(c.partner.id)} className={cn("-mb-px border-b-2 px-3 py-2 text-[14px] font-medium whitespace-nowrap", c.partner.id === copy?.partner.id ? "border-primary-strong text-primary-strong" : "border-transparent text-muted-foreground hover:text-slate-800")} data-testid="report-tab" data-partner={c.partner.first}>
              {c.partner.name}
              <span className="ml-1 font-normal text-muted-foreground">· {c.sentAt ? `sent ${c.sentTime}` : daysLabel(c.partner.days) === "every weekday" ? "weekdays" : daysLabel(c.partner.days)}</span>
            </button>
          ))}
        </div>
      ) : null}
      {copy ? (
        <CopyReview key={`${copy.partner.id}:${resetKey}`} others={copy.sentAt ? [] : copies.filter((c) => c.partner.id !== copy.partner.id && !c.sentAt).map((c) => ({ id: c.partner.id, first: c.partner.first }))} day={day} copy={copy} startEditing={!!startEditing} notes={notes} onNotes={setNotes} unsavedRef={unsaved} stale={stale ? (k, kind) => stale(copy.partner.id, k, kind) : undefined} />
      ) : general ? (
        <CopyReview
          key={`${general.partner.id}:${resetKey}`}
          day={day}
          copy={general}
          startEditing={!!startEditing}
          notes={notes}
          onNotes={setNotes}
          unsavedRef={unsaved}
          stale={stale ? (k, kind) => stale(general.partner.id, k, kind) : undefined}
          meta={
            <p className="mb-2.5 text-[12.5px] leading-[1.5] text-muted-foreground" data-testid="report-meta">
              No partner gets the report today. Add people under Also send to; sending to them does not close the day. Edit and + Note are saved to today&apos;s report.
            </p>
          }
        />
      ) : (
        <p className="text-[13px] text-muted-foreground">No partner gets the report today.</p>
      )}
      </>
      )}
      </div>
    </CenteredWindow>
  );
}

const LINK = "text-[12.5px] font-medium text-primary-strong hover:underline";

/** The link that opens a section's tick list (2026-12-04, Bram: "Change" said nothing): named for what the section lists. */
const SHOW_HIDE_WORD: Partial<Record<SectionKey, string>> = { acquisition: "deals", top: "deals", active: "deals", waiting: "deals", jobs: "jobs", consulting: "leads", startup: "projects" };
function showHideWord(key: SectionKey, capital = false): string {
  const w = SHOW_HIDE_WORD[key] ?? "items";
  return capital ? w[0].toUpperCase() + w.slice(1) : w;
}
export function showHideLabel(key: SectionKey): string {
  return `Show or hide ${showHideWord(key)}`;
}

/** The other partners whose copy can still change today (not sent yet): the "apply to" choices. */
export type OtherPartner = { id: string; first: string };

/**
 * One partner's copy: the note, then the email with the controls on each section (or the email as sent).
 * `local` (Send a report, Bram 2026-11-08): the include box, Change, Edit and + Note work the same way, but nothing is
 * saved to the day; the choices stay in the window and go out with that one send. `meta` replaces the line on top.
 */
export function CopyReview({ day, copy, startEditing, notes, onNotes, unsavedRef, local, meta, stale, others = [] }: { others?: OtherPartner[]; day: string; copy: PartnerCopy; startEditing: boolean; notes: ReportNotes; onNotes: (n: ReportNotes) => void; unsavedRef: React.RefObject<Unsaved | null>; local?: { onChoices: (c: ReportChoices) => void }; meta?: React.ReactNode; stale?: (section: SectionKey, kind: "edit" | "note") => string | null }) {
  const router = useRouter();
  const p = copy.partner;
  const [choices, setChoices] = useState<ReportChoices>(copy.report.choices ?? {});
  const [picking, setPicking] = useState<SectionKey | null>(null);
  // "Apply to all partners" (2026-12-04): the section just unticked, ticked or changed with Show or hide on this copy,
  // and the partners the same choice was already copied to. Asked only when another partner's copy can still change.
  const [offer, setOffer] = useState<{ key: SectionKey; inc: boolean; items: boolean; applied: string[]; busy: boolean } | null>(null);
  // `what`: the section's box ("inc") or its Show or hide list ("items"). Both, when both changed while the row shows.
  const offerFor = (key: SectionKey, what: "inc" | "items") => {
    if (local || !others.length) return;
    setOffer((o) => ({ key, inc: what === "inc" || (o?.key === key && o.inc), items: what === "items" || (o?.key === key && o.items), applied: [], busy: false }));
  };
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [draft, setDraft] = useState("");
  // The text the Edit box opened with (2026-11-16): only a change from it is saved, so text that changed under an open
  // box (a pick, a Now line) is never kept as an edit.
  const [draftBase, setDraftBase] = useState("");
  const openEdit = (key: SectionKey, text: string) => {
    setEditing(key);
    setDraft(text);
    setDraftBase(text);
  };
  const [noting, setNoting] = useState<SectionKey | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  // One record's Today line (2026-11-23): Edit on its card changes that line only, so the section keeps its cards.
  const [lineEditing, setLineEditing] = useState<string | null>(null);
  const [lineDraft, setLineDraft] = useState("");
  const [lineBase, setLineBase] = useState("");
  const openLine = (id: string, text: string) => {
    setLineEditing(id);
    setLineDraft(text);
    setLineBase(text);
  };
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const report = { ...copy.report, choices, notes };
  const sections = buildSections(report);
  const [opened, setOpened] = useState(false);
  if (startEditing && !opened && !copy.sentAt) {
    setOpened(true);
    const first = sections.find((s) => s.included);
    if (first) openEdit(first.key, first.edited ?? first.text);
  }

  const persistChoices = async (next: ReportChoices) => {
    setChoices(next);
    setError(null);
    if (local) {
      local.onChoices(next);
      return true;
    }
    const r = await saveReportChoices(day, p.id, next);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    router.refresh();
    return true;
  };
  const save = (next: ReportChoices) => {
    // Shown at once (outside the transition), so a ticked box stays ticked while it saves.
    setChoices(next);
    start(async () => {
      await persistChoices(next);
    });
  };
  const setInclude = (s: BuiltSection, on: boolean) => {
    const inc = { ...(choices.include ?? {}) };
    if (on === s.standing) delete inc[s.key];
    else inc[s.key] = on;
    if (!on && picking === s.key) setPicking(null);
    if (!on && editing === s.key) setEditing(null);
    if (!on && noting === s.key) setNoting(null);
    save({ ...choices, include: inc });
    offerFor(s.key, "inc");
  };
  const toggleItem = (s: BuiltSection, id: string) => {
    const hid = new Set(choices.hidden?.[s.key] ?? []);
    if (hid.has(id)) hid.delete(id);
    else hid.add(id);
    save({ ...choices, hidden: { ...(choices.hidden ?? {}), [s.key]: [...hid] } });
    offerFor(s.key, "items");
  };
  const toggleTop = (s: BuiltSection, id: string) => {
    const now = (s.pick ?? []).filter((x) => x.on).map((x) => x.id);
    const next = now.includes(id) ? now.filter((x) => x !== id) : now.length < TOP_N ? [...now, id] : now;
    save({ ...choices, top: next });
    offerFor(s.key, "items");
  };
  const applyTo = (s: BuiltSection, ids: string[]) => {
    if (!offer || offer.busy || !ids.length) return;
    setOffer({ ...offer, busy: true });
    setError(null);
    start(async () => {
      const r = await applySectionToPartners(day, s.key, { included: offer.inc ? s.included : undefined, hidden: offer.items && !s.pick ? (choices.hidden?.[s.key] ?? []) : undefined, top: offer.items && s.pick ? (choices.top ?? null) : undefined }, ids);
      if (!r.ok) {
        setError(r.error);
        setOffer((o) => (o ? { ...o, busy: false } : o));
        return;
      }
      setOffer((o) => (o && o.key === s.key ? { ...o, busy: false, applied: [...new Set([...o.applied, ...r.applied])] } : o));
      router.refresh();
    });
  };
  // The Edit box's text to save (2026-11-16): undefined when it did not change since the box opened, null when it is
  // empty or the app's own text (the Edit goes), else the text.
  const editText = (s: BuiltSection): string | null | undefined => {
    const text = draft.replace(/\s+$/, "");
    if (text === draftBase.replace(/\s+$/, "")) return undefined;
    return !text.trim() || text === s.text ? null : text;
  };
  // An Edit is saved once for the day, in every copy (saveSectionEdit); the past report's window keeps it locally.
  const persistEdit = async (s: BuiltSection, text: string | null): Promise<boolean> => {
    const edits = { ...(choices.edits ?? {}) };
    if (text) edits[s.key] = text;
    else delete edits[s.key];
    const next = { ...choices, edits };
    setChoices(next);
    setError(null);
    if (local) {
      local.onChoices(next);
      return true;
    }
    const r = await saveSectionEdit(day, s.key, text);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    router.refresh();
    return true;
  };
  const saveEdit = (s: BuiltSection) => {
    setEditing(null);
    const t = editText(s);
    if (t === undefined) return;
    start(async () => {
      await persistEdit(s, t);
    });
  };
  const persistNote = async (key: SectionKey, text: string) => {
    const t = text.trim();
    const next = { ...notes };
    if (t) next[key] = t;
    else delete next[key];
    setNoting(null);
    onNotes(next);
    setError(null);
    if (local) return true;
    const r = await saveReportNote(day, key, t);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    onNotes(r.notes);
    router.refresh();
    return true;
  };
  const saveNote = (key: SectionKey, text: string) => {
    // The box closes and the note shows at once, as before; the server's copy follows.
    const t = text.trim();
    const next = { ...notes };
    if (t) next[key] = t;
    else delete next[key];
    setNoting(null);
    onNotes(next);
    start(async () => {
      await persistNote(key, text);
    });
  };
  const openNote = (s: BuiltSection) => {
    setNoting(s.key);
    setNoteDraft(s.note ?? "");
  };
  // Saved like the Today line typed on End of day (saveTodayLine): yours from then on; empty goes back to the kept rows.
  const persistLine = async (id: string, text: string): Promise<boolean> => {
    setError(null);
    const r = await saveTodayLine(day, id, text);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    router.refresh();
    return true;
  };
  const saveLine = () => {
    const id = lineEditing;
    const text = lineDraft.replace(/\s+/g, " ").trim();
    setLineEditing(null);
    if (!id || text === lineBase.replace(/\s+/g, " ").trim()) return;
    start(async () => {
      await persistLine(id, text);
    });
  };
  /**
   * Layout H, today's report (2026-11-23): a worked section shows its cards one by one, each with Edit for its Today
   * line, in place of the section's Edit (which turned the cards into plain text). A section already edited that way
   * keeps its Edit, so "Use the app's text" brings the cards back; a section with no cards keeps it too.
   */
  const byCard = (s: BuiltSection) => s.kind === "worked" && isLayoutH(report) && !s.edited && !local && !copy.sentAt && !s.emptyAfterChange && !!s.worked?.length;
  const backToAppText = (s: BuiltSection) => {
    setEditing(null);
    start(async () => {
      await persistEdit(s, null);
    });
  };

  // Carried over (2026-11-08): an Edit or note saved before today's last send, so its words may be behind the numbers.
  const staleLine = (s: BuiltSection): string | null => (stale && s.included ? (s.edited ? stale(s.key, "edit") : null) ?? (s.note ? stale(s.key, "note") : null) : null);
  // Text typed in the open + Note or Edit box and not saved (2026-11-06): the window asks before leaving or sending.
  const noteSec = noting && !copy.sentAt ? sections.find((s) => s.key === noting && s.included) : undefined;
  const editSec = editing && !copy.sentAt ? sections.find((s) => s.key === editing && s.included) : undefined;
  const noteDirty = !!noteSec && noteDraft.trim() !== (noteSec.note ?? "").trim();
  const editDirty = !!editSec && draft.replace(/\s+$/, "") !== draftBase.replace(/\s+$/, "");
  const lineRec = lineEditing && !copy.sentAt ? sections.flatMap((s) => (s.included ? s.worked ?? [] : [])).find((w) => w.id === lineEditing) : undefined;
  const lineDirty = !!lineRec && lineDraft.replace(/\s+/g, " ").trim() !== lineBase.replace(/\s+/g, " ").trim();
  useEffect(() => {
    unsavedRef.current =
      noteDirty || editDirty || lineDirty
        ? {
            items: [...(noteDirty && noteSec ? [{ kind: "note" as const, title: noteSec.title }] : []), ...(editDirty && editSec ? [{ kind: "edit" as const, title: editSec.title }] : []), ...(lineDirty && lineRec ? [{ kind: "line" as const, title: lineRec.name }] : [])],
            save: async () => {
              let ok = true;
              if (noteDirty && noteSec) ok = (await persistNote(noteSec.key, noteDraft)) && ok;
              if (editDirty && editSec) {
                setEditing(null);
                const t = editText(editSec);
                if (t !== undefined) ok = (await persistEdit(editSec, t)) && ok;
              }
              if (lineDirty && lineRec) {
                setLineEditing(null);
                ok = (await persistLine(lineRec.id, lineDraft.replace(/\s+/g, " ").trim())) && ok;
              }
              return ok;
            },
            discard: () => {
              setNoting(null);
              setEditing(null);
              setLineEditing(null);
            },
          }
        : null;
  });
  useEffect(() => () => void (unsavedRef.current = null), [unsavedRef]);

  if (copy.sentAt) {
    return (
      <>
        <p className="mb-2.5 text-[12.5px] text-muted-foreground">
          Sent to {p.name} at {copy.sentTime}. A sent report never changes.
        </p>
        <div className="report-preview report-window report-sent min-w-0 overflow-x-auto text-[13px] text-slate-900" dangerouslySetInnerHTML={{ __html: copy.html }} data-testid="report-preview" />
      </>
    );
  }

  return (
    <>
      {meta ?? (
      <p className="mb-2.5 text-[12.5px] leading-[1.5] text-muted-foreground" data-testid="report-meta">
        To {p.name}
        {p.email ? ` (${p.email})` : ", no email address yet"}. Unticking a section applies to today only;{" "}
        <Link href={personHref(p.id)} className="font-medium text-primary-strong hover:underline" data-testid="report-partner-link">
          {p.first}&apos;s page
        </Link>{" "}
        keeps the standing choice. Edit changes that section&apos;s text for today only. + Note adds a few lines under a section, in every copy that includes it.
      </p>
      )}
      {error ? (
        <p className="mb-2 rounded-md bg-status-missed-bg px-3 py-2 text-[13px] text-status-missed" role="alert">
          {error}
        </p>
      ) : null}
      <div className={cn("report-preview report-window min-w-0 text-[13px] leading-[1.45] text-slate-900", isLayoutH(report) && "rounded-[12px] bg-[#faf9f7] px-4 py-4")} data-testid="report-preview" data-layout={isLayoutH(report) ? "h" : undefined} data-edited={copy.edited ? "1" : "0"}>
        <div dangerouslySetInnerHTML={{ __html: headerHtml(report) }} />
        <div dangerouslySetInnerHTML={{ __html: greetingHtml(report) }} />
        {sections.map((s) => (
          <div key={s.key} className={cn("mt-3", staleLine(s) && "-mx-2 rounded-[8px] px-2 pb-1 outline-2 outline-status-soon-border outline-solid")} data-testid="report-section" data-section={s.key} data-included={s.included ? "1" : "0"} data-edited={s.edited ? "1" : "0"} data-note={s.note ? "1" : "0"} data-stale={staleLine(s) ? "1" : "0"}>
            {staleLine(s) ? (
              <p className="mt-1.5 mb-1 rounded-[6px] bg-status-soon-bg px-2.5 py-1.5 text-[12.5px] text-status-soon" data-testid="section-stale">
                {staleLine(s)}
              </p>
            ) : null}
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 border-b border-slate-100 pb-1">
              <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <label className="inline-flex min-w-0 cursor-pointer items-center gap-x-2">
                <input type="checkbox" checked={s.included} onChange={(e) => setInclude(s, e.target.checked)} className="h-[15px] w-[15px] accent-[var(--primary)]" aria-label={`Include ${s.title}`} data-testid="section-include" />
                <span className={cn("text-[11px] font-semibold tracking-[0.09em] uppercase", s.included ? "text-heading" : "text-slate-400")}>{s.title}</span>
              </label>
                {/* Outside the label (2026-11-16): a click on "Edited" or "Note added" never unticks the section. */}
                {!s.included ? (
                  <span className="text-[11.5px] font-medium text-status-soon">{s.note ? "Left out today, note not sent" : "Left out today"}</span>
                ) : (
                  <>
                    {s.edited ? (
                      <span className="text-[11.5px] font-medium text-muted-foreground" data-testid="section-edited-mark">
                        Edited
                      </span>
                    ) : null}
                    {s.note ? (
                      <span className="text-[11.5px] font-medium text-primary-strong" data-testid="section-note-mark">
                        Note added
                      </span>
                    ) : null}
                  </>
                )}
              </span>
              {s.included ? (
                <span className="ml-auto flex shrink-0 gap-3">
                  {s.choices || s.pick ? (
                    <button type="button" onClick={() => setPicking((k) => (k === s.key ? null : s.key))} className={LINK} aria-expanded={picking === s.key} data-testid="section-change">
                      {showHideLabel(s.key)}
                    </button>
                  ) : null}
                  {editing !== s.key && !byCard(s) ? (
                    <button
                      type="button"
                      onClick={() => openEdit(s.key, s.edited ?? s.text)}
                      className={LINK}
                      data-testid="section-edit"
                    >
                      Edit
                    </button>
                  ) : null}
                  {noting !== s.key ? (
                    <button type="button" onClick={() => openNote(s)} className={LINK} data-testid="section-note-open">
                      {s.note ? "Edit note" : "+ Note"}
                    </button>
                  ) : null}
                  {s.note && noting !== s.key ? (
                    <button type="button" onClick={() => saveNote(s.key, "")} className={LINK} data-testid="section-note-remove">
                      Remove note
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
            {offer?.key === s.key ? <ApplyOffer first={p.first} others={others} applied={offer.applied} busy={offer.busy} onApply={(ids) => applyTo(s, ids)} onClose={() => setOffer(null)} /> : null}
            {picking === s.key && s.included ? <Picker s={s} onToggle={(id) => (s.pick ? toggleTop(s, id) : toggleItem(s, id))} onDone={() => setPicking(null)} /> : null}
            {/* 2026-11-06 (Bram): a note sits first, under the heading and above the section's items. */}
            {noting === s.key && s.included ? (
              <NoteBox key={s.key} title={s.title} value={noteDraft} onChange={setNoteDraft} onSave={() => saveNote(s.key, noteDraft)} onCancel={() => setNoting(null)} hint={local ? "Shows under this section in this send only." : undefined} />
            ) : s.note ? (
              <div className={cn(!s.included && "opacity-[0.38]")} dangerouslySetInnerHTML={{ __html: noteHtml(s.note) }} data-testid="section-note" />
            ) : null}
            {editing === s.key && s.included ? (
              <div className="grid gap-2" data-testid="section-editor">
                {s.key === "opening" ? (
                  <OpeningEditor label={`Edit ${s.title}`} value={draft} onChange={setDraft} testId="section-edit-text" />
                ) : (
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={Math.min(14, Math.max(4, draft.split("\n").length + 1))} className="w-full rounded-[7px] border border-input bg-white px-2.5 py-2 text-[13px] leading-[1.5] text-slate-900 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label={`Edit ${s.title}`} data-testid="section-edit-text" autoFocus />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => saveEdit(s)} className="inline-flex h-[30px] items-center rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[12.5px] font-medium text-white hover:bg-primary-solid-hover" data-testid="section-edit-save">
                    Save
                  </button>
                  <button type="button" onClick={() => setEditing(null)} className="inline-flex h-[30px] items-center rounded-[7px] border border-input bg-white px-3 text-[12.5px] font-medium text-slate-800 hover:bg-slate-50">
                    Cancel
                  </button>
                  {s.edited ? (
                    <button type="button" onClick={() => backToAppText(s)} className="inline-flex h-[30px] items-center rounded-[7px] px-2 text-[12.5px] font-medium text-muted-foreground hover:bg-slate-100" data-testid="section-edit-reset">
                      Use the app&apos;s text
                    </button>
                  ) : null}
                  {s.key === "opening" ? null : <span className="text-[12px] text-muted-foreground">Start a line with &ldquo;- &rdquo; for a bullet; two spaces before it for a line under it.</span>}
                </div>
              </div>
            ) : byCard(s) && s.included ? (
              <div data-testid="section-body" data-by-card="1">
                {(s.worked ?? []).map((w, n) => (
                  <div key={w.id} data-testid="worked-card" data-record={w.id}>
                    <div dangerouslySetInnerHTML={{ __html: workedHtml(w, n + 1) }} />
                    {lineEditing === w.id ? (
                      <div className="mt-2 mb-3 grid gap-2 rounded-[10px] border border-input bg-white px-3 py-2.5" data-testid="today-line-editor">
                        <label className="text-[12px] font-medium text-slate-700" htmlFor={`today-line-${w.id}`}>
                          Today line for {w.name}
                        </label>
                        <input
                          id={`today-line-${w.id}`}
                          value={lineDraft}
                          onChange={(e) => setLineDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              saveLine();
                            }
                          }}
                          maxLength={NOW_MAX}
                          className="h-[34px] w-full rounded-[7px] border border-input bg-white px-2.5 text-[13px] text-slate-900 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          data-testid="today-line-text"
                          autoFocus
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={saveLine} className="inline-flex h-[30px] items-center rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[12.5px] font-medium text-white hover:bg-primary-solid-hover" data-testid="today-line-save">
                            Save
                          </button>
                          <button type="button" onClick={() => setLineEditing(null)} className="inline-flex h-[30px] items-center rounded-[7px] border border-input bg-white px-3 text-[12.5px] font-medium text-slate-800 hover:bg-slate-50">
                            Cancel
                          </button>
                          <span className="text-[12px] text-muted-foreground">Changes this record&apos;s Today line only. Saved empty, the line shows today&apos;s activity on the record.</span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2 mb-1.5 flex justify-end pr-1.5">
                        <button type="button" onClick={() => openLine(w.id, w.today ?? "")} className={LINK} aria-label={`Edit the Today line for ${w.name}`} data-testid="today-line-edit">
                          Edit Today line
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {s.pipeline ? <div dangerouslySetInnerHTML={{ __html: workedPipelineHtml(s) }} /> : null}
              </div>
            ) : (
              <div className={cn(!s.included && "opacity-[0.38]")} dangerouslySetInnerHTML={{ __html: s.emptyAfterChange && !s.edited ? `<div style="font-size:12.5px;color:#64748b">Nothing shown in this section today. Press ${showHideLabel(s.key)} to show them again, or untick the section.</div>${s.kind === "worked" && s.included ? workedPipelineHtml(s) : ""}` : sectionBodyHtml(s) }} data-testid="section-body" />
            )}
          </div>
        ))}
        <div className="mt-3" dangerouslySetInnerHTML={{ __html: closingHtml(copy.report.signName, copy.report.layout === "v8", isLayoutH(copy.report)) }} />
      </div>
    </>
  );
}

/**
 * "Apply to all partners" (Bram, 2026-12-04): shown under a section's heading right after it was unticked, ticked or
 * changed with Show or hide on one partner's copy. All partners, one partner at a time, or this partner only.
 */
const OFFER_BTN = "inline-flex h-[28px] items-center rounded-[7px] border border-input bg-white px-2.5 text-[12.5px] font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-default disabled:opacity-60";
function ApplyOffer({ first, others, applied, busy, onApply, onClose }: { first: string; others: OtherPartner[]; applied: string[]; busy: boolean; onApply: (ids: string[]) => void; onClose: () => void }) {
  const left = others.filter((o) => !applied.includes(o.id));
  const names = (list: OtherPartner[]) => list.map((o) => `${o.first}'s`).join(list.length > 2 ? ", " : " and ");
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[9px] border border-border bg-background px-3.5 py-2" role="status" data-testid="apply-offer">
      {left.length ? (
        <>
          <span className="mr-1 text-[12.5px] text-slate-700" data-testid="apply-offer-text">
            {applied.length ? `Also on ${names(others.filter((o) => applied.includes(o.id)))} report now. Apply to:` : `Changed on ${first}'s report only. Apply to:`}
          </span>
          {others.length > 1 && !applied.length ? (
            <button type="button" disabled={busy} onClick={() => onApply(left.map((o) => o.id))} className={cn(OFFER_BTN, "border-primary-solid bg-primary-solid text-white hover:bg-primary-solid-hover")} data-testid="apply-offer-all">
              All partners
            </button>
          ) : null}
          {left.map((o) => (
            <button key={o.id} type="button" disabled={busy} onClick={() => onApply([o.id])} className={OFFER_BTN} data-testid="apply-offer-one" data-partner={o.first}>
              {o.first}
            </button>
          ))}
          <button type="button" disabled={busy} onClick={onClose} className={cn(LINK, "ml-1")} data-testid="apply-offer-close">
            {applied.length ? "Done" : `${first} only`}
          </button>
        </>
      ) : (
        <>
          <span className="text-[12.5px] text-slate-700" data-testid="apply-offer-text">
            {others.length > 1 ? "The same on every partner's report now." : `The same on ${names(others)} report now.`}
          </span>
          <button type="button" onClick={onClose} className={cn(LINK, "ml-1")} data-testid="apply-offer-close">
            Done
          </button>
        </>
      )}
    </div>
  );
}

/** The "+ Note" box: a few lines (it grows to about 6, then scrolls), Save and Cancel. No AI star here. */
const NOTE_LINE = 19.5;
const NOTE_PAD = 16;
const NOTE_MIN_LINES = 3;
const NOTE_MAX_LINES = 6;

function NoteBox({ title, value, onChange, onSave, onCancel, hint }: { title: string; value: string; onChange: (v: string) => void; onSave: () => void; onCancel: () => void; hint?: string }) {
  const fit = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, NOTE_MAX_LINES * NOTE_LINE + NOTE_PAD + 2)}px`;
  };
  return (
    <div className="mt-1.5 mb-2 grid gap-2" data-testid="section-note-box">
      <textarea
        ref={fit}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          fit(e.target);
        }}
        rows={NOTE_MIN_LINES}
        maxLength={NOTE_MAX}
        placeholder="Add a few lines for your partner: context, why it matters, what to watch"
        className="block w-full resize-none overflow-y-auto rounded-[7px] border border-input bg-white px-2.5 py-2 text-[13px] leading-[1.5] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        style={{ minHeight: NOTE_MIN_LINES * NOTE_LINE + NOTE_PAD + 2, maxHeight: NOTE_MAX_LINES * NOTE_LINE + NOTE_PAD + 2 }}
        aria-label={`Note under ${title}`}
        data-testid="section-note-text"
        autoFocus
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onSave} className="inline-flex h-[30px] items-center rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[12.5px] font-medium text-white hover:bg-primary-solid-hover" data-testid="section-note-save">
          Save
        </button>
        <button type="button" onClick={onCancel} className="inline-flex h-[30px] items-center rounded-[7px] border border-input bg-white px-3 text-[12.5px] font-medium text-slate-800 hover:bg-slate-50" data-testid="section-note-cancel">
          Cancel
        </button>
        <span className="text-[12px] text-muted-foreground">{hint ?? "Shows under this section in every copy that includes it. Today only."}</span>
      </div>
    </div>
  );
}

/** Change: tick what a section shows today; for Top 3 deals, pick the 3 deals (a deal taken out goes to Active). */
function Picker({ s, onToggle, onDone }: { s: BuiltSection; onToggle: (id: string) => void; onDone: () => void }) {
  const top = !!s.pick;
  const list = top ? s.pick!.map((x) => ({ id: x.id, label: x.label, stage: x.stage, on: x.on })) : (s.choices ?? []).map((x) => ({ ...x, stage: null as string | null }));
  const shown = list.filter((x) => x.on).length;
  return (
    <div className="mb-3 rounded-[9px] border border-border bg-background px-3.5 py-2.5" data-testid="section-picker" data-section={s.key}>
      <div className="mb-1 flex justify-between gap-2 text-[12px] font-semibold text-heading">
        <span>{top ? `Pick the ${TOP_N} deals that lead the report · ${shown} of ${TOP_N} picked` : `${showHideWord(s.key, true)} shown today · ${shown} of ${list.length}`}</span>
        <button type="button" onClick={onDone} className={LINK} data-testid="picker-done">
          Done
        </button>
      </div>
      {list.map((x) => (
        <label key={x.id} className={cn("-mx-1 grid cursor-pointer grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-2.5 rounded-[5px] px-1 py-[5px] text-[13.5px] hover:bg-slate-100", x.on ? "font-medium text-primary-strong" : "text-slate-800")} data-testid="picker-option" data-id={x.id} data-on={x.on ? "1" : "0"}>
          <input type="checkbox" checked={x.on} disabled={top && !x.on && shown >= TOP_N} onChange={() => onToggle(x.id)} className="mt-[3px] h-4 w-4 accent-[var(--primary)]" />
          <span className="min-w-0">
            {x.label}
            {x.stage ? <span className="font-normal text-muted-foreground"> · {x.stage}</span> : null}
          </span>
          <span className="text-[12.5px] text-primary-strong">{top && x.on ? "in" : ""}</span>
        </label>
      ))}
      <p className="mt-1.5 text-[12.5px] text-muted-foreground">{top ? "A deal taken out of the top 3 goes to Active if it was worked on. Nothing repeats." : "Applies to today only. Edit rewrites the text instead."}</p>
    </div>
  );
}
