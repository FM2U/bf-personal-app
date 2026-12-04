"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Eye, Loader2 } from "lucide-react";
import { approveAndSend, keepDraft, redraftReport, saveTodayLine, saveOpening, saveReasons, saveTomorrow, saveWeeklyReview, setPartnerToday, putShortReport } from "@/app/actions/accountability";
import type { ReasonDraft } from "@/lib/accountability/ask-ai";
import type { EndOfDayPage } from "@/lib/accountability/data";
import { dueLine, getsLabel, sendLabel } from "@/lib/accountability/partners";
import { includesLine, REVIEW_QUESTIONS, reviewAnswered, sentSections, type WeeklyReview } from "@/lib/accountability/report-sections";
import { PARTNER_BOX, ReportWindow } from "@/components/app/work/report-window";
import { NO_RECIPIENTS, RecipientPicker, recipientCount, recipientsTo, type Recipients } from "@/components/app/work/send-report";
import { loadSendReportDay, saveReportExtras, sendExtrasNow, sendReport, sendReportSetup, type SendReportDayData, type SendReportSetup } from "@/app/actions/send-report";
import type { PartnerCopy } from "@/lib/accountability/data";
import { reportFor } from "@/lib/accountability/report-email";
import { REPORT_SECTIONS } from "@/lib/accountability/partners";
import type { ReportChoices, ReportNotes, SectionKey } from "@/lib/accountability/report-sections";
import { DONE_AREAS, judgedMark, MARK_WORD, owedReasons, sendChecklist, todayStrip, type DayNumbers, type Judged, type TodayPart } from "@/lib/accountability/targets";
import type { AskContext } from "@/lib/work/ask-ai";
import { AccountabilityTabs, type EodBadge } from "@/components/app/nav-links";
import { AiCardStar, AiFieldStar, AskAiPill, type EodExtras } from "@/components/app/work/ask-ai";
import { StatusMark } from "@/components/app/work/targets-ui";
import { Drawer } from "@/components/app/work/drawer";
import { TodaysActivityCard } from "@/components/app/work/todays-activity";
import { CountsCheckCard } from "@/components/app/work/counts-check";
import { OPENING_MAX } from "@/lib/accountability/opening-format";
import { OpeningEditor, OpeningShown } from "@/components/app/work/opening-editor";
import { AiButton, Confirm, Figure, Line1, Line2, Name, Pill, PinnedBlock, ROW_BUTTON_BASE, ROW_GRIDS, RowButton, Rows, WorkCard, WorkHeader } from "@/components/app/work/ui";
import { ListingsReviewedButton } from "@/components/app/work/listings-reviewed";
import { eodCountdown, minutesLeftWords } from "@/lib/work/settings";
import { personHref } from "@/lib/work/people";
import { cn } from "@/lib/utils";

/**
 * End of day (batch C, approved 2026-10-31; Edit batch C items 9 to 12; push B edits 2026-11-03). Two columns at desktop
 * width (the right one about 40% of the width; stacked on the phone), their tops level. Left, what Bram does: the
 * Today tiles (hybrid of 2026-11-05, Option A: white tiles with no label above them, the TODAY label gone 2026-11-05, a big number over a small-caps
 * label, 4 a row on desktop and 2 on the phone, Next actions done two tiles wide with its area split; a zero is light
 * gray, Waiting red above 0), each tile opening a small drawer with the items behind it; the Targets card with the status mark, the Commitment
 * pill, and a one-line reason box on each missed Commitment (the field star drafts it; "Same reason for all" fills
 * every box), with reasons owed from a skipped day under their own heading. Right: the "Report to Jake" card (hybrid of
 * 2026-11-05, Option B): the "Before you send" checklist (Reasons, Fridays the Weekly review, Tomorrow's line, each
 * row a circle that turns into a green check, a click scrolling to its card and outlining it for a moment, "N of M
 * done" at the right), View report, Approve and send, Edit, Send a report, then a Partner | Gets | Sections table (View
 * shows a partner's sections as a list); then "What matters tomorrow". View report opens the report window (src/components/app/work/report-window.tsx) with
 * the email exactly as it will be sent and the include box, Change, and Edit on each section. Approve and send works
 * from the card or the window, with the same check for missing reasons.
 *
 * Push D (approved 2026-11-04): on Fridays a Weekly review card under Targets asks three questions (What went well
 * this week, What slipped, Next week's focus); each answer saves when the box loses focus, goes into Friday's report
 * as the Weekly review section (include, Change, Edit like every section), and the checklist counts them (2 of 3).
 */
const INPUT = "h-9 w-full min-w-0 rounded-[7px] border border-input bg-white px-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-slate-50 disabled:text-slate-500";
const FIG = "w-[82px]";
const GRID = ROW_GRIDS.eodTarget;
/**
 * The partner table on the report card: the checkbox (fix list item 1, 2026-11-06), Partner | Gets | Sections | View,
 * the columns the same on every row.
 */
const PT_ROW = "grid grid-cols-[16px_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)_44px] items-center gap-3";
/** Push J (2026-11-23): the question when Listings reviewed is not entered yet and Approve and send is pressed. */
const REVIEWED_CHECK = "Listings reviewed is not entered yet. Enter today's number (0 if none), or send anyway.";
const BTN_LG = "inline-flex h-[38px] w-full min-w-0 shrink-0 min-[421px]:w-auto min-[421px]:flex-1 min-[421px]:basis-0 items-center justify-center gap-2 rounded-[7px] border px-4 text-sm font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50";

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

/** "Jake", "Jake and Sarah", "Jake, Sarah and Ann". */
const andNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function EndOfDayBoard({ data, openSend = false }: { data: EndOfDayPage; /** ?send=1 (Send a report on Reports): the window opens with Also send to open. */ openSend?: boolean }) {
  const router = useRouter();
  const { day } = data;
  // Push B: one copy per partner due today (their own sections); the window has a tab per copy.
  const copies = data.copies;
  const [sel, setSel] = useState<string | null>(copies[0]?.partner.id ?? null);
  const copy = copies.find((c) => c.partner.id === sel) ?? copies[0] ?? null;
  const partner = copy?.partner ?? null;
  const first = partner?.first ?? "your partner";
  // Fix list item 1: the partners unticked for today (one setting for the card and the window), read again whenever
  // the page brings back a different set from the server.
  const serverSkipped = copies.filter((c) => c.skipped).map((c) => c.partner.id).join(",");
  const [seenSkipped, setSeenSkipped] = useState(serverSkipped);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set(serverSkipped ? serverSkipped.split(",") : []));
  if (seenSkipped !== serverSkipped) {
    setSeenSkipped(serverSkipped);
    setSkippedIds(new Set(serverSkipped ? serverSkipped.split(",") : []));
  }
  const ticked = (id: string) => !skippedIds.has(id);
  const unsent = copies.filter((c) => !c.sentAt && ticked(c.partner.id));
  const toNames = (list: typeof copies) => andNames(list.map((c) => c.partner.first));
  const [reasons, setReasons] = useState<Record<string, string>>(data.reasons);
  const [tomorrow, setTomorrow] = useState(data.tomorrow);
  const [opening, setOpening] = useState(data.opening);
  // Step 4 (2026-11-15): after a save or a Redraft the page brings the saved text. A box takes it only when the saved
  // text changed and the box still shows what was loaded before, so text you are typing is never replaced.
  const nowMap = (lines: EndOfDayPage["todayLines"]) => Object.fromEntries(lines.map((l) => [l.id, l.text]));
  const [nowText, setNowText] = useState<Record<string, string>>(() => nowMap(data.todayLines));
  const [loaded, setLoaded] = useState({ opening: data.opening, tomorrow: data.tomorrow, now: nowMap(data.todayLines) });
  const savedNow = nowMap(data.todayLines);
  const nowChanged = Object.keys({ ...savedNow, ...loaded.now }).some((id) => (savedNow[id] ?? "") !== (loaded.now[id] ?? ""));
  if (loaded.opening !== data.opening || loaded.tomorrow !== data.tomorrow || nowChanged) {
    if (loaded.opening !== data.opening && opening === loaded.opening) setOpening(data.opening);
    if (loaded.tomorrow !== data.tomorrow && tomorrow === loaded.tomorrow) setTomorrow(data.tomorrow);
    if (nowChanged) {
      const next = { ...nowText };
      for (const id of Object.keys({ ...savedNow, ...loaded.now })) {
        if ((savedNow[id] ?? "") !== (loaded.now[id] ?? "") && (nowText[id] ?? "") === (loaded.now[id] ?? "")) next[id] = savedNow[id] ?? "";
      }
      setNowText(next);
    }
    setLoaded({ opening: data.opening, tomorrow: data.tomorrow, now: savedNow });
  }
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [review, setReview] = useState<WeeklyReview>({ well: data.review?.well ?? "", slipped: data.review?.slipped ?? "", focus: data.review?.focus ?? "" });
  const [state, setState] = useState<{ status: EndOfDayPage["state"]; sentTime: string | null; skipReason: string | null }>({ status: data.state, sentTime: data.sentTime, skipReason: data.skipReason });
  const [windowOpen, setWindowOpen] = useState<false | "view" | "edit">(openSend ? "view" : false);
  const [resetKey, setResetKey] = useState(0);
  const [shared, setShared] = useState(false);
  const [sharedText, setSharedText] = useState("");
  const [check, setCheck] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [, start] = useTransition();
  const [sending, startSend] = useTransition();
  const [focused, setFocused] = useState<string | null>(null);
  /** The Today strip part whose drawer is open. */
  const [drawer, setDrawer] = useState<TodayPart | null>(null);
  const requestId = useRef(newRequestId());
  // "Also send to" (Bram, 2026-11-08): more people for today's send, for today only; they get the copy of the partner
  // whose tab is open in the review window, right after Approve and send.
  // Saved with the day (Bram, 2026-11-08): the people under Also send to and the note under the greeting, so closing
  // the window keeps them and the automatic send at the send time includes them.
  const [also, setAlsoState] = useState<Recipients>(() => ({ chosen: data.extras.chosen, fresh: data.extras.fresh.map((f, i) => ({ ...f, key: `saved-${i}` })) }));
  const [alsoOpen, setAlsoOpen] = useState(openSend);
  // One report window (Bram, 2026-11-08): the people and the sent days, read when the window first needs them.
  const [setupData, setSetupData] = useState<SendReportSetup | null>(null);
  const [alsoError, setAlsoError] = useState<string | null>(null);
  const alsoPeople = setupData?.people ?? null;
  const alsoRequest = useRef(newRequestId());
  const alsoCount = recipientCount(also);
  const nameOf = (r: Recipients) => andNames([...r.chosen.map((id) => alsoPeople?.find((p) => p.id === id)?.name ?? "a contact"), ...r.fresh.map((f) => f.name || f.email)]);
  const alsoNames = nameOf(also);
  const loadSetup = () => {
    if (!setupData) sendReportSetup().then((r) => (r.ok ? setSetupData(r) : setAlsoError(r.error)));
  };
  useEffect(() => {
    if (openSend) loadSetup();
    // Only on the first visit with ?send=1.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openAlso = () => {
    setAlsoOpen((o) => !o);
    loadSetup();
  };
  const openWindow = (how: "view" | "edit" | "send") => {
    setWindowOpen(how === "send" ? "view" : how);
    if (how === "send") setAlsoOpen(true);
    loadSetup();
  };
  // The note under the greeting: for this send only, in every copy (partners and the people added).
  const [intro, setIntroState] = useState(data.extras.intro);
  const [pastIntro, setPastIntro] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const extrasDirty = useRef(false);
  const latestExtras = useRef<{ also: Recipients; intro: string; from: string | null }>({ also, intro, from: null });
  const flushExtras = async (): Promise<boolean> => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (!extrasDirty.current) return true;
    extrasDirty.current = false;
    const x = latestExtras.current;
    const r = await saveReportExtras(day, { chosen: x.also.chosen, fresh: x.also.fresh.map((f) => ({ email: f.email, name: f.name, save: f.save })), from: x.from, intro: x.intro });
    if (!r.ok) setError(r.error);
    return r.ok;
  };
  const queueExtras = (a: Recipients, t: string, wait: number) => {
    latestExtras.current = { also: a, intro: t, from: copy?.partner.id ?? (copies.length ? null : data.general.partner.id) };
    extrasDirty.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flushExtras(), wait);
  };
  const setAlso = (r: Recipients) => {
    setAlsoState(r);
    queueExtras(r, intro, 0);
  };
  // A sent day picked in the window: its report as it was then, changes for that send only.
  const [viewDay, setViewDay] = useState(day);
  const [past, setPast] = useState<{ data: SendReportDayData | null; error: string | null; choices: ReportChoices; notes: ReportNotes; key: number }>({ data: null, error: null, choices: {}, notes: {}, key: 0 });
  const [pastTo, setPastTo] = useState<Recipients>(NO_RECIPIENTS);
  const [pastLine, setPastLine] = useState<string | null>(null);
  const pastRequest = useRef(newRequestId());
  const isPast = viewDay !== day;
  const introShown = isPast ? pastIntro : intro;
  const setIntro = (t: string) => {
    if (isPast) return setPastIntro(t);
    setIntroState(t);
    queueExtras(also, t, 700);
  };
  const pickDay = (d: string) => {
    setViewDay(d);
    setPastLine(null);
    setPastTo(NO_RECIPIENTS);
    setPast((x) => ({ data: null, error: null, choices: {}, notes: {}, key: x.key + 1 }));
    if (d === day) return;
    loadSendReportDay(d).then((r) => setPast((x) => (r.ok ? { data: r, error: null, choices: {}, notes: r.kind === "data" ? (r.report.notes ?? {}) : {}, key: x.key + 1 } : { ...x, error: r.error })));
  };
  const ALL_SECTIONS = REPORT_SECTIONS.map((x) => x.key);
  const pastFirst = pastTo.chosen.length ? (alsoPeople?.find((p) => p.id === pastTo.chosen[0])?.name ?? "") : (pastTo.fresh[0]?.name ?? "");
  const pastCopy: PartnerCopy | null =
    isPast && past.data?.kind === "data"
      ? (() => {
          const name = pastFirst || "there";
          const f = name.split(/\s+/)[0] || "there";
          const report = { ...reportFor(past.data.report, { name, first: f, sections: ALL_SECTIONS }, past.choices), notes: past.notes, intro: pastIntro.trim() || null };
          return { partner: { id: "_past", name, first: f, email: null, days: [], sections: ALL_SECTIONS }, report, html: "", edited: false, sentAt: null, sentTime: null, skipped: false };
        })()
      : null;
  // An Edit or note saved before today's last send (2026-11-08): marked in the window, since the numbers may have moved.
  const stale = (copyId: string, section: SectionKey, kindOf: "edit" | "note") => {
    const t = kindOf === "edit" ? (data.editedAt[`edit:${section}`] ?? data.editedAt[`${copyId}:${section}`]) : data.editedAt[`note:${section}`];
    const last = data.lastSentAt;
    if (!t || !last || t >= last) return null;
    const at = (ts: string) => new Intl.DateTimeFormat("en-US", { timeZone: data.tz, hour: "numeric", minute: "2-digit" }).format(new Date(ts)).toLowerCase();
    return kindOf === "edit"
      ? `Edited at ${at(t)}, before the report went out at ${at(last)}. The numbers may have changed since: review this text, change it, or click Edit, then Use the app's text.`
      : `Note added at ${at(t)}, before the report went out at ${at(last)}. Review it, change it, or remove it.`;
  };
  const [alsoLine, setAlsoLine] = useState<string | null>(null);
  const tomorrowRef = useRef<HTMLTextAreaElement>(null);
  const closed = state.status !== "open";
  const judged = data.judged;
  const asked = useMemo(() => judged.filter((j) => j.judged && !j.met && j.commitment), [judged]);
  const owedPrev = data.owed;
  const owedKey = (j: Judged) => `owed:${owedPrev!.day}:${j.targetId}`;
  // The new layout (2026-11-15) sends no targets, so missing reasons do not hold up the report.
  const owedLeft = data.v8 ? 0 : owedReasons(judged, reasons).length + (owedPrev ? owedPrev.items.filter((j) => !String(reasons[owedKey(j)] ?? "").trim()).length : 0);
  const met = judged.filter((j) => j.judged && j.met).length;
  const judgedCount = judged.filter((j) => j.judged).length;
  const badge: EodBadge = state.status === "sent" ? "Sent" : state.status === "skipped" ? "Skipped" : data.eodTime.short;
  /** The weekly review day's name (the review card shows on that day only; Friday unless changed in Settings). */
  const dayWord = data.dateLabel.split(",")[0];
  const checks = sendChecklist(data.v8 ? null : owedLeft, tomorrow, data.tomorrowLabel, data.review ? reviewAnswered(review) : null, data.v8 ? opening : null, data.v8 ? data.reviewed : null);
  const checksDone = checks.filter((c) => c.done).length;
  /** The partner whose sections show under the table (View). */
  const [openPartner, setOpenPartner] = useState<string | null>(null);
  const page: AskContext = { page: "end_of_day", label: `End of day, ${data.dateLabel}` };
  // What is still missing before sending: the reasons and the tomorrow line.
  const needs = [owedLeft ? `${owedLeft} ${owedLeft === 1 ? "reason" : "reasons"} still needed` : null, data.review && reviewAnswered(review) < 3 ? `Weekly review ${reviewAnswered(review)} of 3` : null, !tomorrow.trim() ? `${data.tomorrowLabel}'s line still empty` : null, data.v8 && data.reviewed && !data.reviewed.entered ? "Listings reviewed not entered yet" : null].filter((x): x is string => !!x);
  const reportTitle = copies.length > 1 ? `Reports to ${toNames(copies)}` : partner ? `Report to ${first}` : "Report";
  const kind = data.friday ? "Daily and week report" : "Daily report";
  // Sent to one partner and not yet to another (a failed send): said under the buttons.
  const partly = copies.some((c) => c.sentAt) && unsent.length ? `Sent to ${toNames(copies.filter((c) => c.sentAt))}; ${toNames(unsent)} still to send` : null;

  // The tomorrow box starts at two lines and grows with wrapped text.
  useEffect(() => {
    const ta = tomorrowRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }, [tomorrow]);

  const saveReason = (patch: Record<string, string>) =>
    start(async () => {
      setError(null);
      const r = await saveReasons(day, patch);
      if (!r.ok) return setError(r.error);
      if (!r.owed) setCheck(null);
      router.refresh();
    });
  const applyShared = (v: string) => {
    setSharedText(v);
    const patch: Record<string, string> = {};
    for (const j of asked) patch[j.targetId] = v;
    for (const j of owedPrev?.items ?? []) patch[owedKey(j)] = v;
    setReasons((r) => ({ ...r, ...patch }));
  };
  const useDrafts = (drafts: ReasonDraft[]) => {
    const patch: Record<string, string> = {};
    for (const d of drafts) patch[d.targetId] = d.reason;
    setReasons((r) => ({ ...r, ...patch }));
    saveReason(patch);
  };
  const saveLine = (text: string) =>
    start(async () => {
      setError(null);
      const r = await saveTomorrow(day, text);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  const redraft = async () => {
    setDrafting(true);
    setDraftNote(null);
    setError(null);
    const r = await redraftReport(day);
    setDrafting(false);
    if (!r.ok) return setError(r.error);
    const n = [r.wrote.opening ? "the opening" : null, r.wrote.tomorrow ? `${data.tomorrowLabel === "Tomorrow" ? "tomorrow's" : `${data.tomorrowLabel}'s`} line` : null, r.wrote.today ? `${r.wrote.today} Today ${r.wrote.today === 1 ? "line" : "lines"}` : null].filter(Boolean);
    setDraftNote(n.length ? `Drafted ${n.join(", ")}. Check them before you send.` : "Nothing to draft: everything is typed or kept.");
    router.refresh();
  };
  const keep = (part: "opening" | "tomorrow" | "today", id?: string) =>
    start(async () => {
      setError(null);
      const r = await keepDraft(day, part, id ?? null);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  const saveNow = (id: string, text: string) =>
    start(async () => {
      setError(null);
      const r = await saveTodayLine(day, id, text);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  const draftMark = (part: "opening" | "tomorrow" | "today", id?: string, keepLabel = "Keep") => (
    <span className="inline-flex items-center gap-2 text-[12px]" data-testid={`draft-mark-${part}`}>
      <span className="rounded-full border border-violet/30 bg-violet/10 px-2 py-px font-semibold text-violet">AI draft</span>
      {!closed ? (
        <button type="button" onClick={() => keep(part, id)} className="font-medium text-primary-strong hover:underline" data-testid={`draft-keep-${part}`}>
          {keepLabel}
        </button>
      ) : null}
    </span>
  );
  const saveOpeningText = (text: string) =>
    start(async () => {
      setError(null);
      const r = await saveOpening(day, text);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  const useLine = (text: string) => {
    setTomorrow(text);
    saveLine(text);
  };
  const saveAnswer = (patch: Partial<WeeklyReview>) =>
    start(async () => {
      setError(null);
      const r = await saveWeeklyReview(day, patch);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  const applyShort = async () => {
    const r = await putShortReport(day, sel);
    if (!r.ok) {
      setError(r.error);
      return null;
    }
    setResetKey((k) => k + 1);
    router.refresh();
    return r.html;
  };
  const togglePartner = (id: string, on: boolean) => {
    const before = skippedIds;
    const next = new Set(skippedIds);
    if (on) next.delete(id);
    else next.add(id);
    setSkippedIds(next);
    setError(null);
    start(async () => {
      const r = await setPartnerToday(day, id, on);
      if (!r.ok) {
        setSkippedIds(before);
        return setError(r.error);
      }
      router.refresh();
    });
  };
  const send = (force = false) =>
    startSend(async () => {
      setError(null);
      setCheck(null);
      if (!(await flushExtras())) return;
      // Nobody due left to send to: the people under Also send to only, and the day stays as it is (2026-11-08).
      if (!(state.status === "open" && unsent.length)) {
        if (!alsoCount) return;
        const x = await sendExtrasNow(day, alsoRequest.current);
        if (!x.ok) return setError(x.error);
        setAlsoLine(`Sent to ${andNames(x.sentTo)}.${state.status === "open" && data.partners.length ? " Today's report to your partners is still to send." : ""}`);
        setAlsoState(NO_RECIPIENTS);
        setIntroState("");
        setAlsoOpen(false);
        alsoRequest.current = newRequestId();
        router.refresh();
        return;
      }
      // Push J (2026-11-23): Listings reviewed not entered yet asks first (a reminder, not a block).
      if (!force && data.v8 && data.reviewed && !data.reviewed.entered) return setCheck(REVIEWED_CHECK);
      const r = await approveAndSend(day, requestId.current, force);
      if (!r.ok) {
        if (r.reason === "reasons") return setCheck(r.error);
        setError(r.error);
        if (r.reason === "partial") router.refresh();
        return;
      }
      setState({ status: "sent", sentTime: r.sentTime, skipReason: null });
      let line = r.alreadySent ? "This report was already sent." : null;
      if (r.alsoTo?.length) {
        line = `${line ? `${line} ` : ""}Also sent to ${andNames(r.alsoTo)}`;
        setAlsoState(NO_RECIPIENTS);
        setAlsoOpen(false);
      }
      if (r.alsoError) setError(`Sent to your partners. Not sent to ${alsoNames}: ${r.alsoError}`);
      setIntroState("");
      setNote(line);
      router.refresh();
    });
  const sendPast = () =>
    startSend(async () => {
      setError(null);
      const x = await sendReport({ day: viewDay, sections: ALL_SECTIONS, intro: pastIntro, to: recipientsTo(pastTo), requestId: pastRequest.current, choices: past.choices, notes: past.notes });
      if (!x.ok) return setError(x.error);
      setPastLine(`Sent the report of ${setupData?.days.find((d) => d.day === viewDay)?.label ?? viewDay} to ${andNames(x.sentTo)}. That day stays as it was.`);
      setPastTo(NO_RECIPIENTS);
      setPastIntro("");
      pastRequest.current = newRequestId();
      router.refresh();
    });
  const focusFirstReason = () => {
    setCheck(null);
    setWindowOpen(false);
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>("[data-testid=reason-input]");
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 0);
  };
  /** A checklist row: scroll to its card and outline it for a moment. */
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goCard = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const pad = (document.querySelector<HTMLElement>("[data-testid=eod-sticky]")?.offsetHeight ?? 0) + 16;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - pad), behavior: "smooth" });
    document.querySelectorAll(".field-flash").forEach((x) => x.classList.remove("field-flash"));
    el.classList.add("field-flash");
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => el.classList.remove("field-flash"), 1400);
  };
  const extras: EodExtras = { day, tomorrow, closed: closed ? (state.status as "sent" | "skipped") : null, onUseReasons: useDrafts, onUseTomorrow: useLine, onUseShort: applyShort };
  const n = data.numbers;
  const cardIds = { reasons: "eod-targets", review: "eod-review", tomorrow: "eod-tomorrow", opening: "eod-opening", reviewed: "eod-activity" };
  const checkBox = check ? (
    <Confirm tone="warn" testId="send-check">
      <span>{check}</span>
      {check === REVIEWED_CHECK ? (
        <ListingsReviewedButton day={day} className={cn(ROW_BUTTON_BASE, "border-input bg-white text-slate-800 hover:bg-slate-50")} testId="send-check-reviewed">
          Enter them
        </ListingsReviewedButton>
      ) : (
        <RowButton onClick={focusFirstReason} data-testid="send-check-give">
          Give them
        </RowButton>
      )}
      <RowButton tone="primary" onClick={() => send(true)} disabled={sending} data-testid="send-check-anyway">
        Send anyway
      </RowButton>
    </Confirm>
  ) : null;
  // While sending: "Sending…" with the small spinner the Sample data buttons use, grayed until the result shows.
  const sendLabelNow = sending ? (
    <>
      <Loader2 className="h-[15px] w-[15px] shrink-0 animate-spin" aria-hidden />
      <span role="status">Sending…</span>
    </>
  ) : state.status === "open" && unsent.length ? (
    sendLabel(unsent.length)
  ) : alsoCount ? (
    `Send to ${alsoCount === 1 ? alsoNames : `${alsoCount} people`}`
  ) : (
    sendLabel(unsent.length)
  );
  const partnersPending = state.status === "open" && unsent.length > 0;
  // Sent or skipped: one line above the checklist (the mockup's Sent state).
  const statusLine =
    state.status === "sent" ? (
      <RStat tone="green">
        Sent to {copies.length ? toNames(copies) : first} at {state.sentTime}
      </RStat>
    ) : state.status === "skipped" ? (
      <RStat tone="amber">Skipped today</RStat>
    ) : null;
  const checkCount = state.status === "sent" ? { text: `Sent ${state.sentTime ?? ""}`.trim(), tone: "green" } : state.status === "skipped" ? { text: "Skipped", tone: "amber" } : checksDone === checks.length ? { text: "All done", tone: "green" } : { text: `${checksDone} of ${checks.length} done`, tone: "plain" };

  return (
    <>
      <PinnedBlock testId="eod-sticky">
        <WorkHeader
          title={
            <>
              End of day ·{" "}
              <span className="whitespace-nowrap" data-testid="eod-title-date">
                {data.titleDate}
              </span>
            </>
          }
          slimTitle="End of day"
          right={
            <>
              <EodTimeLine data={data} status={state.status} sentTime={state.sentTime} />
              <AskAiPill context={page} extras={extras} />
            </>
          }
        />
        <AccountabilityTabs eodBadge={badge} tight />
      </PinnedBlock>

      {error ? (
        <p className="mb-3 rounded-lg border border-status-missed-border bg-status-missed-bg px-3.5 py-2.5 text-[13px] text-status-missed" role="alert" data-testid="eod-error">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 min-[1000px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="eod-columns">
        <div className="flex min-w-0 flex-col gap-4" data-testid="eod-left">
          <TodayTiles parts={todayStrip(n, data.threshold)} onOpen={setDrawer} />
          {data.state === "open" || data.activity.length ? <TodaysActivityCard day={data.day} rows={data.activity} dropped={data.activityDropped} targets={data.workTargets} closed={closed} /> : null}
          {/* 2026-12-03 (Bram): the report's six counts with what is behind each, while the day is open. */}
          {!closed && data.countCheck ? <CountsCheckCard day={data.day} tz={data.tz} check={data.countCheck} /> : null}

          <WorkCard
            id="eod-targets"
            title="Targets"
            count={null}
            actions={
              <>
                <span className="tabular rounded-full bg-status-neutral-bg px-2 py-px text-[11px] font-semibold leading-4 text-status-neutral" data-testid="eod-met-count">
                  {judgedCount < judged.length ? `${met} of ${judgedCount} met today · ${judged.length} targets` : `${met} of ${judged.length} met`}
                </span>
                {asked.length + (owedPrev?.items.length ?? 0) >= 2 && !closed ? (
                  <button type="button" onClick={() => setShared((s) => !s)} className="text-[12.5px] font-medium text-primary-strong hover:underline" data-testid="same-reason-toggle">
                    Same reason for all
                  </button>
                ) : null}
                <AiCardStar context={{ ...page, card: "Reasons" }} extras={extras} />
              </>
            }
            testId="eod-targets"
          >
            {shared && !closed ? (
              <div className="flex flex-wrap items-center gap-2.5 border-b border-primary-border bg-primary-soft px-[22px] py-2.5" data-testid="same-reason-bar">
                <span className="text-[12.5px] font-medium whitespace-nowrap text-primary-strong">One reason for every missed commitment</span>
                <div className="relative min-w-0 flex-1 basis-[240px]">
                  <input value={sharedText} onChange={(e) => applyShared(e.target.value)} onBlur={() => sharedText.trim() && saveReason(Object.fromEntries([...asked.map((j) => [j.targetId, sharedText]), ...(owedPrev?.items ?? []).map((j) => [owedKey(j), sharedText])]))} placeholder="Type it once; each box below gets it" className={cn(INPUT, "pr-9")} data-testid="same-reason-input" />
                </div>
              </div>
            ) : null}
            <Rows testId="eod-rows">
              {judged.map((j) => {
                const ask = j.judged && !j.met && j.commitment && !closed;
                const given = !!String(reasons[j.targetId] ?? "").trim();
                return (
                  <div key={j.targetId} className={cn("grid items-center gap-y-1.5 border-t border-slate-100 px-[22px] py-[13px] first:border-t-0", GRID.cls, GRID.gapCls)} data-testid="eod-target" data-target={j.name} data-met={judgedMark(j) === "met" ? "1" : judgedMark(j) === "missed" ? "0" : "now"} data-asks={ask ? "1" : "0"}>
                    <div className={cn("min-w-0", GRID.textMarginCls)} data-row-text>
                      <Line1>
                        <Name>{j.name}</Name>
                        {j.commitment ? <Pill tone="blue">Commitment</Pill> : null}
                      </Line1>
                      <Line2>{j.line}</Line2>
                    </div>
                    <StatusMark mark={judgedMark(j)} />
                    <Figure value={j.figure} label={MARK_WORD[judgedMark(j)]} tone={judgedMark(j) === "missed" ? "red" : "plain"} className={cn(FIG, j.met && "[&>b]:text-status-met")} testId="eod-figure" />
                    {ask || (closed && j.judged && !j.met && j.commitment) ? (
                      <div className="col-span-3 mt-0.5 grid grid-cols-1 items-center gap-x-3 gap-y-1.5 sm:grid-cols-[150px_minmax(0,1fr)]">
                        <span className="text-[12.5px] font-medium whitespace-nowrap text-status-missed">Why missed, one line</span>
                        <div className="relative min-w-0">
                          <input
                            value={reasons[j.targetId] ?? ""}
                            onChange={(e) => setReasons((r) => ({ ...r, [j.targetId]: e.target.value }))}
                            onFocus={() => setFocused(j.targetId)}
                            onBlur={(e) => {
                              setFocused(null);
                              if ((e.target.value ?? "") !== (data.reasons[j.targetId] ?? "")) saveReason({ [j.targetId]: e.target.value });
                            }}
                            placeholder="Type it, or press the star for a draft"
                            disabled={closed}
                            className={cn(INPUT, "pr-9")}
                            data-testid="reason-input"
                            data-target={j.name}
                          />
                          {!closed ? <AiFieldStar context={{ ...page, card: "Reasons" }} field={{ key: "eod_reason", label: `Reason, ${j.name}`, current: reasons[j.targetId] ?? "", extra: `The missed commitment: ${j.name} ${j.figure}.` }} visible={!given || focused === j.targetId} onUse={(t) => { setReasons((r) => ({ ...r, [j.targetId]: t })); saveReason({ [j.targetId]: t }); }} /> : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </Rows>
            {owedPrev ? (
              <div className="pt-1" data-testid="eod-owed-group">
                <div className="label-caps mx-[22px] mt-1 border-b border-rule py-1.5 pb-[7px]" data-testid="eod-owed-heading">
                  Owed from {owedPrev.dayLabel}
                </div>
                <Rows className="pt-0">
                  {owedPrev.items.map((j) => (
                    <div key={owedKey(j)} className={cn("grid items-center gap-y-1.5 border-t border-slate-100 px-[22px] py-[13px] first:border-t-0", GRID.cls, GRID.gapCls)} data-testid="eod-owed" data-target={j.name}>
                      <div className={cn("min-w-0", GRID.textMarginCls)} data-row-text>
                        <Line1>
                          <Name>{j.name}</Name>
                          <Pill tone="blue">Commitment</Pill>
                        </Line1>
                        <Line2>{j.line}</Line2>
                      </div>
                      <StatusMark mark="missed" />
                      <Figure value={j.figure} label="Missed" tone="red" className={FIG} />
                      <div className="col-span-3 mt-0.5 grid grid-cols-1 items-center gap-x-3 gap-y-1.5 sm:grid-cols-[150px_minmax(0,1fr)]">
                        <span className="text-[12.5px] font-medium whitespace-nowrap text-status-missed">Why missed, one line</span>
                        <input value={reasons[owedKey(j)] ?? ""} onChange={(e) => setReasons((r) => ({ ...r, [owedKey(j)]: e.target.value }))} onBlur={(e) => saveReason({ [owedKey(j)]: e.target.value })} placeholder="The reason still owed from the skipped day" disabled={closed} className={INPUT} data-testid="reason-input" data-target={j.name} />
                      </div>
                    </div>
                  ))}
                </Rows>
              </div>
            ) : null}
            <p className="px-[22px] pt-1 pb-4 text-[12.5px] text-muted-foreground" data-testid="eod-targets-note">
              {data.weekJudged ? `It is ${data.weekEndName}, so the per-week targets are judged today. ` : data.weekday ? `The per-week targets are judged on ${data.weekEndName}; today judges the per-weekday ones. ` : "No targets are judged today: it is not one of your work days (Settings, Work settings). "}
              {data.v8 ? "Only commitments ask for a reason; reasons stay here in the app (the report no longer lists targets)." : "Only commitments ask for a reason; the reason goes into the report as written."}
            </p>
          </WorkCard>

          {data.review ? (
            <WorkCard id="eod-review" title="Weekly review" sub={`${dayWord}s. Goes into ${dayWord}'s report.`} actions={<span className="tabular rounded-full bg-status-neutral-bg px-2 py-px text-[11px] font-semibold leading-4 text-status-neutral" data-testid="eod-review-count">{reviewAnswered(review)} of 3 written</span>} testId="eod-review">
              <div className="flex flex-col gap-3.5 px-[22px] pt-3 pb-4">
                {REVIEW_QUESTIONS.map((q) => {
                  const value = review[q.key];
                  const fieldId = `eod-review-${q.key}`;
                  return (
                    <div key={q.key} className="min-w-0" data-testid="eod-review-field" data-key={q.key}>
                      <label htmlFor={fieldId} className="mb-1 block text-[12.5px] font-medium text-slate-700">
                        {q.question}
                      </label>
                      <div className="relative">
                        <textarea
                          id={fieldId}
                          rows={2}
                          value={value}
                          onChange={(e) => setReview((r) => ({ ...r, [q.key]: e.target.value }))}
                          onFocus={() => setFocused(fieldId)}
                          onBlur={(e) => {
                            setFocused(null);
                            if (e.target.value.trim() !== (data.review?.[q.key] ?? "").trim()) saveAnswer({ [q.key]: e.target.value });
                          }}
                          placeholder={q.key === "focus" ? "One or two lines" : "One or two lines, from the week"}
                          disabled={closed}
                          className="block w-full resize-y rounded-[7px] border border-input bg-white px-3 py-2 pr-10 text-sm leading-[1.5] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-slate-50 disabled:text-slate-600"
                          data-testid="eod-review-input"
                        />
                        {!closed ? (
                          <AiFieldStar
                            context={{ ...page, card: "Weekly review" }}
                            field={{ key: "weekly_review", label: q.question, current: value }}
                            visible={!value.trim() || focused === fieldId}
                            onUse={(t) => {
                              setReview((r) => ({ ...r, [q.key]: t }));
                              saveAnswer({ [q.key]: t });
                            }}
                            className="top-5 translate-y-0"
                          />
                        ) : null}
                      </div>
                    </div>
                  );
                })}
                <p className="text-[12.5px] text-muted-foreground">Each answer saves when you leave the box. Partners who get the Weekly review section see it in {dayWord}&apos;s report; an empty answer goes out as &ldquo;(still to write)&rdquo;.</p>
              </div>
            </WorkCard>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4" data-testid="eod-right">
          <WorkCard id="report-card" title={reportTitle} sub={`${kind} · ${data.dateLabel}`} actions={<AiCardStar context={{ ...page, card: "Report" }} extras={extras} />} testId="report-card">
            <div className="px-[22px] pt-3 pb-4">
              {statusLine ? (
                <div className="mb-3" data-testid="report-status" data-state={state.status}>
                  {statusLine}
                </div>
              ) : null}
              <div data-testid="eod-checklist" data-state={state.status} data-done={checksDone} data-total={checks.length} data-owed={owedLeft} data-needs={needs.length}>
                <div className="flex items-baseline justify-between gap-3 border-b border-rule pb-1.5">
                  <span className="label-caps">Before you send</span>
                  <span className={cn("tabular text-[12.5px] font-medium whitespace-nowrap", checkCount.tone === "green" ? "text-status-met" : checkCount.tone === "amber" ? "text-status-soon" : "text-muted-foreground")} data-testid="eod-checklist-count">
                    {checkCount.text}
                  </span>
                </div>
                <div className="mt-1">
                  {checks.map((c) => (
                    <button key={c.key} type="button" onClick={() => goCard(cardIds[c.key])} className="row-hover -mx-2 grid w-[calc(100%+16px)] grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-3 p-2 text-left" data-testid="eod-check" data-key={c.key} data-done={c.done ? "1" : "0"} data-state={c.state}>
                      <span className={cn("inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px]", c.done ? "border-status-met-solid bg-status-met-bg text-status-met-solid" : "border-input bg-white")} aria-hidden>
                        {c.done ? <Check className="h-[11px] w-[11px]" strokeWidth={3} /> : null}
                      </span>
                      <span className="min-w-0 text-[13.5px] font-medium text-slate-900">{c.label}</span>
                      <span className={cn("text-right text-[12.5px] font-medium whitespace-nowrap", c.done ? "text-status-met" : "text-status-soon")}>{c.state}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div id="report-acts" className="mt-3 flex flex-col gap-2 min-[421px]:flex-row" data-testid="report-acts">
                <button type="button" onClick={() => openWindow("view")} aria-haspopup="dialog" className={cn(BTN_LG, "border-primary-strong bg-white text-primary-strong hover:bg-primary-soft")} data-testid="report-view">
                  <Eye className="h-[15px] w-[15px]" aria-hidden />
                  View report
                </button>
                <button type="button" onClick={() => send(false)} disabled={sending || !((state.status === "open" && unsent.length) || alsoCount)} className={cn(BTN_LG, "border-primary-solid bg-primary-solid text-white hover:border-primary-solid-hover hover:bg-primary-solid-hover")} data-testid="report-send" data-count={unsent.length} data-busy={sending ? "1" : "0"}>
                  {sendLabelNow}
                </button>
              </div>
              {checkBox && !windowOpen ? <div className="mt-3">{checkBox}</div> : null}
              {state.status === "sent" ? (
                <Confirm tone="ok" className="mt-3" testId="sent-line">
                  Sent through Gmail{note ? `. ${note}` : ""}. Replies will show on Reports and on {copies.length > 1 ? "each partner's" : `${first}'s`} timeline.
                </Confirm>
              ) : state.status === "skipped" ? (
                <Confirm tone="warn" className="mt-3" testId="skipped-line">
                  Skipped: {state.skipReason}. It shows on Reports as &ldquo;Not sent&rdquo;, and any reason still owed is asked on the next End of day.
                </Confirm>
              ) : null}
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px]">
                {state.status === "open" ? (
                  <>
                    <button type="button" onClick={() => openWindow("edit")} className="font-medium text-muted-foreground hover:text-primary-strong" data-testid="report-edit">
                      Edit
                    </button>
                  </>
                ) : null}
                {/* Send a report (Bram, 2026-11-07): today's or an earlier report, to anyone with an email address. */}
                <button type="button" onClick={() => openWindow("send")} aria-haspopup="dialog" className="font-medium text-muted-foreground hover:text-primary-strong" data-testid="send-a-report">
                  Send a report
                </button>
                {state.status === "open" && partly ? (
                  <span className="min-w-0 text-[12.5px] text-muted-foreground sm:ml-auto sm:text-right" data-testid="report-due-line">
                    {partly}
                  </span>
                ) : state.status === "open" && unsent.length ? (
                  // Bram, 2026-11-08: with Send automatically on, the report sends itself at the send time (Settings, Work settings);
                  // off (the default since 2026-11-15), the line says when it is due.
                  <span className="min-w-0 text-[12.5px] text-muted-foreground sm:ml-auto sm:text-right" data-testid="report-auto-line">
                    {data.autoSend ? `Goes out by itself at ${data.eodTime.long}` : `Send by ${data.eodTime.long}: press Approve and send`}
                  </span>
                ) : null}
              </div>
              {copies.length ? (
                <div className="mt-4 border-t border-border pt-3.5" data-testid="eod-partners">
                  <div className={cn(PT_ROW, "border-b border-rule pb-1.5")}>
                    <span />
                    <span className="label-caps figure-label">Partner</span>
                    <span className="label-caps figure-label">Gets</span>
                    <span className="label-caps figure-label">Sections</span>
                    <span />
                  </div>
                  {copies.map((c) => {
                    const open = openPartner === c.partner.id;
                    const count = sentSections(c.report).length;
                    const on = ticked(c.partner.id);
                    return (
                      <div key={c.partner.id} className="border-b border-slate-100 last:border-b-0" data-testid="eod-partner" data-partner={c.partner.first} data-open={open ? "1" : "0"} data-on={on ? "1" : "0"}>
                        <div className={cn(PT_ROW, "py-[9px] text-[13px] text-slate-700")}>
                          <input type="checkbox" checked={on} disabled={closed || !!c.sentAt} onChange={(e) => togglePartner(c.partner.id, e.target.checked)} aria-label={`Send today's report to ${c.partner.name}`} className={PARTNER_BOX} data-testid="eod-partner-check" />
                          <Link href={personHref(c.partner.id)} className={cn("min-w-0 text-sm font-semibold break-words hover:underline", on ? "text-slate-900" : "text-slate-400")} data-testid="eod-partner-name">
                            {c.partner.first}
                          </Link>
                          <span className={cn("min-w-0", !on && "text-slate-400")} data-testid="eod-partner-gets">
                            {getsLabel(c.partner.days)}
                          </span>
                          <span className={cn("tabular min-w-0", !on && "text-slate-400")} data-testid="eod-partner-count">
                            {on ? `${count} ${count === 1 ? "section" : "sections"}` : "Skipped today"}
                          </span>
                          <button type="button" onClick={() => setOpenPartner(open ? null : c.partner.id)} aria-expanded={open} className="text-right text-[12.5px] font-medium text-primary-strong hover:underline" data-testid="eod-partner-view">
                            {open ? "Hide" : "View"}
                          </button>
                        </div>
                        {open ? (
                          <p className="pb-[11px] text-[12.5px] leading-[1.55] text-slate-700" data-testid="eod-partner-sections">
                            {includesLine(c.report)}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                  {state.status === "open" && alsoCount ? (
                    <p className="mt-2.5 text-[12.5px] text-slate-700" data-testid="eod-also-line">
                      Also sending to {alsoNames} with Approve and send (today only).
                    </p>
                  ) : null}
                  <Link href="/work/people?view=people" className="mt-2.5 inline-block text-[12.5px] font-medium text-primary-strong hover:underline" data-testid="eod-manage-partners">
                    Manage partners
                  </Link>
                </div>
              ) : (
                <p className="mt-4 border-t border-border pt-3.5 text-[12.5px] leading-[1.5] text-muted-foreground" data-testid="report-includes">
                  {data.partners.length ? (
                    <>No partner gets the report today. Each partner&apos;s days are on their page under Contacts. To send today&apos;s report anyway, click Send a report above.</>
                  ) : (
                    <>
                      No accountability partner yet. Add a person under{" "}
                      <Link href="/work/people?view=people" className="font-medium text-primary-strong hover:underline">
                        Contacts
                      </Link>{" "}
                      with the role Accountability partner.
                    </>
                  )}
                </p>
              )}
            </div>
          </WorkCard>

          {data.v8 ? (
            // The report's opening (v8, Bram 2026-11-15): a few lines on the day, under the greeting.
            <WorkCard
              id="eod-opening"
              title="Opening"
              actions={
                <>
                  {data.drafts.opening ? draftMark("opening") : null}
                  {!closed ? (
                    <AiButton busy={drafting} onClick={redraft} data-testid="redraft">
                      Redraft
                    </AiButton>
                  ) : null}
                </>
              }
              testId="eod-opening"
            >
              <div className="px-[22px] pt-3 pb-4">
                {draftNote ? (
                  <p className="mb-2 text-[12.5px] text-muted-foreground" data-testid="redraft-note">
                    {draftNote}
                  </p>
                ) : null}
                {closed ? (
                  <OpeningShown value={opening} />
                ) : (
                  <OpeningEditor
                    label="Opening"
                    value={opening}
                    onChange={setOpening}
                    onLeave={(text) => {
                      if (text !== data.opening) saveOpeningText(text);
                    }}
                    placeholder="A bold heading for each kind of work, with one or two bullets under it"
                  />
                )}
                {opening.length > OPENING_MAX ? (
                  <p className="mt-2 text-[12.5px] font-medium text-status-soon" data-testid="opening-too-long">
                    The opening can be up to {OPENING_MAX} characters. This one has {opening.length}; the text after that is not saved.
                  </p>
                ) : null}
                <p className="mt-2 text-[12.5px] text-muted-foreground">A bold heading for each kind of work, with one or two bullets under it on what was done and its result. No counts: the report shows them under the opening. Redraft writes the opening, tomorrow&apos;s line and the Today lines again where they are empty or still an AI draft.</p>
              </div>
            </WorkCard>
          ) : null}

          {data.v8 && data.todayLines.length ? (
            // Release 4 (2026-11-16): each record worked on today has a "Today:" line in the report, drafted by the AI
            // at 4:00 pm from its kept rows of Today's activity; empty, the report lists those rows.
            <WorkCard id="eod-today-lines" title="Today lines" actions={data.todayLines.filter((l) => l.ai).length > 1 ? draftMark("today", undefined, "Keep all") : undefined} hint={data.todayLines.filter((l) => l.ai).length > 1 ? undefined : "What you did on each record worked on today"} testId="eod-today-lines">
              <div className="px-[22px] pt-1 pb-3">
                {data.todayLines.map((l) => (
                  <div key={l.id} className="grid grid-cols-1 gap-1 border-t border-slate-100 py-2.5 first:border-t-0" data-testid="today-line" data-ai={l.ai ? "1" : "0"}>
                    <div className="flex min-w-0 items-baseline justify-between gap-2 text-[12.5px]">
                      <span className="min-w-0 truncate">
                        <span className="text-muted-foreground">{l.track} · </span>
                        <span className="font-semibold text-heading">{l.name}</span>
                      </span>
                      {l.ai ? (
                        <span className="inline-flex shrink-0 items-center gap-2 text-[11.5px]">
                          <span className="rounded-full border border-violet/30 bg-violet/10 px-2 py-px font-semibold text-violet">AI draft</span>
                          {!closed ? (
                            <button type="button" onClick={() => keep("today", l.id)} className="text-[12px] font-medium text-primary-strong hover:underline" data-testid="today-keep">
                              Keep
                            </button>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                    <textarea
                      rows={2}
                      value={nowText[l.id] ?? ""}
                      onChange={(e) => setNowText((x) => ({ ...x, [l.id]: e.target.value }))}
                      onBlur={(e) => {
                        if (e.target.value !== l.text) saveNow(l.id, e.target.value);
                      }}
                      placeholder={l.fallback ? `Empty: the report lists today's activity (${l.fallback})` : "What you did on it today"}
                      disabled={closed}
                      maxLength={220}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      className="block w-full min-w-0 resize-none rounded-[7px] border border-input bg-white px-2.5 py-1.5 text-[13px] leading-[1.45] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-slate-50"
                      aria-label={`Today: ${l.name}`}
                      data-testid="today-input"
                    />
                  </div>
                ))}
              </div>
            </WorkCard>
          ) : null}

          <WorkCard id="eod-tomorrow" title={data.tomorrowLabel === "Tomorrow" ? "What matters tomorrow" : `What matters ${data.tomorrowLabel}`} actions={<>{data.drafts.tomorrow ? draftMark("tomorrow") : null}<AiCardStar context={{ ...page, card: "What matters tomorrow" }} extras={extras} /></>} testId="eod-tomorrow">
            <div className="px-[22px] pt-3 pb-4">
              <div className="relative">
                <textarea
                  ref={tomorrowRef}
                  rows={2}
                  value={tomorrow}
                  onChange={(e) => setTomorrow(e.target.value)}
                  onFocus={() => setFocused("tomorrow")}
                  onBlur={(e) => {
                    setFocused(null);
                    if (e.target.value !== data.tomorrow) saveLine(e.target.value);
                  }}
                  placeholder="One line about the next working day"
                  disabled={closed}
                  className="block w-full resize-none overflow-hidden rounded-[7px] border border-input bg-white px-3 py-2.5 pr-10 text-sm leading-[1.5] text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-slate-50 disabled:text-slate-600"
                  aria-label="What matters tomorrow"
                  data-testid="tomorrow-input"
                />
                {!closed ? <AiFieldStar context={{ ...page, card: "What matters tomorrow" }} field={{ key: "tomorrow_line", label: "What matters tomorrow", current: tomorrow }} visible={!tomorrow.trim() || focused === "tomorrow"} onUse={useLine} className="top-5 translate-y-0" /> : null}
              </div>
              <p className="mt-2 text-[12.5px] text-muted-foreground">{data.tomorrowLabel === "Tomorrow" ? "Tomorrow's line. Ends the report and opens Home tomorrow." : `${data.tomorrowLabel}'s line. Ends the report and opens Home on ${data.tomorrowLabel}.`}</p>
            </div>
          </WorkCard>
        </div>
      </div>
      <ReportWindow
        open={!!windowOpen}
        onOpenChange={(o) => {
          setWindowOpen(o ? "view" : false);
          if (o) return;
          // Today's people and note are saved with the day; an earlier day's changes go (the Discard question asked first).
          void flushExtras();
          setAlsoOpen(false);
          setAlsoLine(null);
          setPastIntro("");
          if (isPast) pickDay(day);
        }}
        day={day}
        skipped={skippedIds}
        onPartner={closed ? null : togglePartner}
        sel={copy?.partner.id ?? null}
        onSel={setSel}
        title={isPast ? `Report of ${setupData?.days.find((d) => d.day === viewDay)?.label ?? viewDay}` : reportTitle}
        sub={isPast ? "As it was sent that day. Send it again to anyone; that day stays as it was." : `${kind} · ${data.dateLabel} · ${state.status === "sent" ? `sent at ${state.sentTime}` : state.status === "skipped" ? "not sent today" : `as it will be sent at ${data.eodTime.long}`}`}
        top={
          <div className="mb-4 grid gap-3 border-b border-slate-100 pb-4" data-testid="report-top">
            <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] items-center gap-x-4">
              <label htmlFor="report-day" className="label-caps figure-label">
                Which report
              </label>
              <select id="report-day" value={viewDay} onChange={(e) => pickDay(e.target.value)} className={cn(INPUT, "max-w-[320px]")} data-testid="report-day-select">
                <option value={day}>Today, {data.titleDate}</option>
                {(setupData?.days ?? [])
                  .filter((d) => !d.today && d.day !== day)
                  .map((d) => (
                    <option key={d.day} value={d.day}>
                      {d.label}
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] items-start gap-x-4">
              <label htmlFor="report-intro" className="label-caps figure-label pt-2">
                Note under the greeting
              </label>
              <textarea id="report-intro" value={introShown} onChange={(e) => setIntro(e.target.value)} rows={2} maxLength={1200} placeholder={isPast ? "Optional, this send only: who you are, why you are sending it" : "Optional, saved with today's report: who you are, why you are sending it"} className={cn(INPUT, "h-auto py-2 leading-[1.45]")} data-testid="report-intro" />
            </div>
          </div>
        }
        general={copies.length ? null : { ...data.general, report: { ...data.general.report, intro: intro.trim() || null } }}
        copies={copies.map((c) => (c.sentAt || !intro.trim() ? c : { ...c, report: { ...c.report, intro: intro.trim() } }))}
        stale={stale}
        localDirty={isPast && (recipientCount(pastTo) > 0 || Object.keys(past.choices).length > 0 || !!pastIntro.trim())}
        past={
          isPast
            ? {
                key: `${viewDay}:${past.key}`,
                copy: pastCopy,
                html: past.data?.kind === "html" ? past.data.html : null,
                notes: past.notes,
                onNotes: (n) => setPast((x) => ({ ...x, notes: n })),
                onChoices: (c) => setPast((x) => ({ ...x, choices: c })),
                loading: past.error ?? (past.data ? null : "Loading that day's report…"),
                to: (
                  <div className="mb-4 rounded-[9px] border border-border bg-background px-3.5 py-2.5" data-testid="report-past-to">
                    <span className="label-caps figure-label mb-2 block">Send to</span>
                    {alsoPeople ? <RecipientPicker people={alsoPeople} value={pastTo} onChange={setPastTo} testId="report-past-picker" /> : <p className="text-[12.5px] text-muted-foreground">{alsoError ?? "Loading your contacts…"}</p>}
                  </div>
                ),
              }
            : null
        }
        startEditing={windowOpen === "edit"}
        resetKey={resetKey}
        alsoTo={
          !isPast ? (
            <div className="mb-3 rounded-[9px] border border-border bg-background px-3.5 py-2.5" data-testid="report-also">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-700">
                <span className="label-caps figure-label">Also send to</span>
                <span className="min-w-0" data-testid="report-also-names">
                  {alsoCount ? alsoNames : "Nobody else"}
                </span>
                <button type="button" onClick={openAlso} aria-expanded={alsoOpen} className="ml-auto text-[12.5px] font-medium text-primary-strong hover:underline" data-testid="report-also-open">
                  {alsoOpen ? "Done" : alsoCount ? "Change" : "+ Add someone"}
                </button>
              </div>
              {alsoOpen ? (
                <div className="mt-2.5">
                  {alsoPeople ? (
                    <RecipientPicker people={alsoPeople} value={also} onChange={setAlso} exclude={copies.map((c) => c.partner.id)} testId="report-also-picker" />
                  ) : alsoError ? (
                    <p className="text-[12.5px] text-status-missed">{alsoError}</p>
                  ) : (
                    <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Loading your contacts…
                    </p>
                  )}
                </div>
              ) : null}
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                Today only. They get {copy ? `${copy.partner.first}'s copy (the tab open below)` : "the report shown below"}
                {partnersPending ? ", sent with Approve and send." : ". Sending to them does not close the day."}
              </p>
            </div>
          ) : null
        }
        footerNote={isPast ? (pastLine ?? "Sending an earlier report again changes nothing about that day.") : alsoLine ? alsoLine : checkBox ?? (state.status === "open" && needs.length ? (data.v8 ? `${needs.join(" · ")}.` : `${needs.join(" · ")}. Gaps go out as "(still to give)".`) : state.status === "open" ? (partly ?? dueLine(data.partners, day)) : state.status === "sent" ? `Sent to ${toNames(copies)} at ${state.sentTime}.` : "Skipped today. Nothing is sent.")}
        sendButton={
          isPast ? (
            <button type="button" onClick={sendPast} disabled={sending || !recipientCount(pastTo) || !past.data} className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[13px] font-medium text-white hover:bg-primary-solid-hover disabled:opacity-50" data-testid="report-window-send" data-busy={sending ? "1" : "0"}>
              {sending ? sendLabelNow : recipientCount(pastTo) > 1 ? `Send to ${recipientCount(pastTo)} people` : "Send"}
            </button>
          ) : partnersPending || alsoCount ? (
            <button type="button" onClick={() => send(false)} disabled={sending} className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-primary-solid bg-primary-solid px-3 text-[13px] font-medium text-white hover:bg-primary-solid-hover disabled:opacity-50" data-testid="report-window-send" data-busy={sending ? "1" : "0"}>
              {sendLabelNow}
            </button>
          ) : null
        }
      />
      {drawer ? <TodayDrawer part={drawer} n={n} threshold={data.threshold} stalled={data.report.stalledAt} dateLabel={data.dateLabel} onClose={() => setDrawer(null)} /> : null}
    </>
  );
}

/**
 * The line at the top right of End of day (approved 2026-11-05): "Report at 5:30 pm · 1 hr 12 min left" before the
 * End of day time (Settings), "· time passed" after it while the report is neither sent nor skipped, "Report sent 5:41
 * pm" once sent, "Report skipped today" once skipped. A page left open into another day drops the countdown. It starts
 * from the server's clock (no hydration mismatch), then follows the browser's, updated at each new minute.
 */
function EodTimeLine({ data, status, sentTime }: { data: EndOfDayPage; status: EndOfDayPage["state"]; sentTime: string | null }) {
  const [now, setNow] = useState(data.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    timer = setTimeout(tick, 0);
    const onShow = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);
  const at = `Report at ${data.eodTime.long}`;
  let parts: string[];
  let tone: "plain" | "passed" = "plain";
  if (status === "sent") parts = [sentTime ? `Report sent ${sentTime}` : "Report sent"];
  else if (status === "skipped") parts = ["Report skipped today"];
  else {
    const c = eodCountdown(new Date(now), data.tz, data.day, data.eodTime.hhmm);
    parts = c.kind === "left" ? [at, minutesLeftWords(c.minutes)] : c.kind === "passed" ? [at, "time passed"] : [at];
    if (c.kind === "passed") tone = "passed";
  }
  return (
    <span className="min-w-0" data-testid="eod-date" data-state={status} data-tone={tone}>
      {parts.map((p, n) => (
        <span key={p}>
          {n ? " " : ""}
          <span className="whitespace-nowrap">
            {p}
            {n < parts.length - 1 ? " ·" : ""}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The status line on the report card: a dot and the words, green or amber. */
function RStat({ tone, children }: { tone: "green" | "amber"; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-[7px] text-[13.5px] font-semibold", tone === "green" ? "text-status-met" : "text-status-soon")} data-testid="report-status-line" data-tone={tone}>
      <i className="block h-2 w-2 shrink-0 rounded-full bg-current" aria-hidden />
      <span>{children}</span>
    </span>
  );
}

/**
 * The Today tiles (hybrid of 2026-11-05, Option A; was the one-line Today strip of Edit batch C, item 10): a white
 * tile per figure (no label above them since 2026-11-05, so their top is level with the report card's), a big number over a small-caps label. Four a row when the column is wide
 * enough (desktop), two on the phone; Next actions done is two tiles wide with its area split under the label ("Deals 2
 * · Rosara 1"; the split wraps between areas, never inside one). A zero is light gray; Waiting is red above 0. Each
 * tile opens the drawer listing its items. The tiles of a row are the same height, so numbers and labels stay level.
 */
function TodayTiles({ parts, onOpen }: { parts: TodayPart[]; onOpen: (p: TodayPart) => void }) {
  return (
    <section className="@container min-w-0" aria-label="Today" data-testid="eod-today">
      <div className="grid grid-cols-2 gap-2 @min-[560px]:grid-cols-4" data-testid="eod-today-tiles">
        {parts.map((p) => {
          const areas = (p.key === "done" || p.key === "calls") && p.value && p.detail ? p.detail.split(" · ") : [];
          const alert = p.key === "waits" && p.value > 0;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => onOpen(p)}
              aria-label={`${p.value} ${p.words}${p.detail ? `: ${p.detail}` : ""}. Show the list.`}
              className={cn("row-hover flex min-w-0 flex-col items-start rounded-[10px] border border-border bg-white px-3 pt-2.5 pb-[11px] text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-input", p.key === "done" && "col-span-2")}
              data-testid="eod-today-part"
              data-key={p.key}
              data-count={p.value}
              data-alert={alert ? "1" : "0"}
            >
              <b className={cn("tabular text-[22px] leading-[26px]", !p.value ? "font-medium text-slate-400" : alert ? "font-semibold text-status-missed" : "font-semibold text-slate-900")} data-testid="eod-today-value">
                {p.value}
              </b>
              <span className="label-caps figure-label mt-1 max-w-full">
                <span className={alert ? "text-status-missed" : undefined}>{p.words}</span>
              </span>
              {areas.length ? (
                <span className="mt-[3px] text-[12px] leading-[1.35] text-slate-600" data-testid="eod-today-areas">
                  {areas.map((a, n) => (
                    <span key={a}>
                      {n ? " " : ""}
                      <span className="whitespace-nowrap">
                        {a}
                        {n < areas.length - 1 ? " ·" : ""}
                      </span>
                    </span>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const DRAWER_TITLE: Record<TodayPart["key"], string> = { screened: "Listings screened today", moved: "Deals moved today", calls: "Calls and meetings today", emails: "Emails sent today", done: "Next actions done today", todos: "To-dos done today", waits: "Waiting on someone" };

/**
 * The drawer behind one Today tile: the items it counts, one per row. Edits of Nov 5 (item 4): each row
 * is a link to its record (the listing or deal, the person or the deal an email was on, the record a next action was
 * done on, the To-dos page for a to-do), with the shared row hover; it opens in the same tab.
 */
function TodayDrawer({ part, n, threshold, stalled, dateLabel, onClose }: { part: TodayPart; n: DayNumbers; threshold: number; /** Stalled after (days), 2026-11-08. */ stalled?: number; dateLabel: string; onClose: () => void }) {
  type Item = { name: string; detail?: string | null; note?: string | null; tone?: "red" | "green" | "plain"; href?: string | null };
  let items: Item[] = [];
  let empty = "None yet today.";
  if (part.key === "screened") items = n.screenedList.map((x) => ({ name: x.name, detail: x.outcome === "interested" ? "Interested" : `Passed${x.reason ? `: ${x.reason}` : ""}`, tone: x.outcome === "interested" ? "green" : "plain", href: x.href }));
  else if (part.key === "moved") {
    items = n.moves.map((m) => ({ name: m.name, detail: `${m.from ?? "New"} to ${m.to}${m.lane !== "Deals" ? ` · ${m.lane}` : ""}`, note: m.keyFinding ? `Key finding: ${m.keyFinding}` : null, href: m.href }));
    empty = "No stage move today.";
  } else if (part.key === "calls") items = n.contactsList.filter((c) => c.kind === "call").map((c) => ({ name: c.name, detail: c.method === "video" ? "Video call" : c.method === "meeting" ? "Meeting" : "Call", href: c.href }));
  else if (part.key === "emails") items = n.contactsList.filter((c) => c.kind === "email").map((c) => ({ name: c.name, detail: "Email sent", href: c.href }));
  else if (part.key === "done") {
    // Push E2: by area, in the Area selector's order; the area leads each line.
    items = DONE_AREAS.flatMap((area) => n.actionsDoneList.filter((a) => a.area === area).map((a) => ({ name: a.name, detail: a.label ? `${area} · ${a.label}` : area, href: a.href })));
  } else if (part.key === "todos") {
    items = (n.todosDone?.list ?? []).map((t) => ({ name: t || "A to-do", href: "/work/todos" }));
    empty = "No to-do checked off today.";
  } else {
    // Edits of Nov 5 (item 5): one row per wait of 5+ days (a deal with two such waits has two rows).
    items = n.waits.map((w) => ({ name: w.name, detail: `${w.days} days${w.kind === "person" ? " · Contacts" : w.who ? ` · ${w.who}` : ""}`, note: w.what ? `Waiting on: ${w.what}${w.since ? `, since ${w.since}` : ""}` : null, tone: w.days >= (stalled ?? threshold * 2) ? "red" : "plain", href: w.href }));
    empty = `Nobody has kept you waiting ${threshold}+ days.`;
  }
  const body = (it: Item) => (
    <>
      <div className="text-sm font-semibold text-slate-900">{it.name}</div>
      {it.detail ? <div className={cn("mt-0.5 text-[13px]", it.tone === "red" ? "font-medium text-status-missed" : it.tone === "green" ? "font-medium text-status-met" : "text-slate-700")}>{it.detail}</div> : null}
      {it.note ? <div className="mt-0.5 text-[12.5px] text-muted-foreground italic">{it.note}</div> : null}
    </>
  );
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={DRAWER_TITLE[part.key]} sub={`${dateLabel} · ${part.value} ${part.words}${part.detail ? `: ${part.detail}` : ""}`} testId="eod-today-drawer">
      {items.length ? (
        <ul className="-mx-7 flex flex-col" data-testid="eod-today-items" data-key={part.key}>
          {items.map((it, i) => (
            <li key={`${it.name}-${i}`} className="border-t border-slate-100 first:border-t-0" data-testid="eod-today-item">
              {it.href ? (
                <Link href={it.href} className="row-hover block px-7 py-2.5" data-testid="eod-today-link">
                  {body(it)}
                </Link>
              ) : (
                <div className="px-7 py-2.5">{body(it)}</div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground" data-testid="eod-today-empty">
          {empty}
        </p>
      )}
      <p className="mt-4 text-[12.5px] text-muted-foreground">Counted from what you did in the app. The report&apos;s Today tiles show the same figures.</p>
    </Drawer>
  );
}
