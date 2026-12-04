import { describe, expect, it } from "vitest";
import {
  askedForReason, weekCount, weekendCount, withWeekend, workWeekOf as thisWeekFor, DONE_AREAS, judgedMark, mostMissedIn, reportTiles, MARK_WORD, countIn, todayStrip, countedDays, DEFAULT_TARGETS, dayNumbers, EMPTY_FACTS, judgeDay, judgeWeek, metThisWeek, mostMissed, noReasonText, owedFromLastClosed, owedReasons, pastWeeks, reportSummary, sendChecklist, targetView, tileEodLine, tileTargetLine, tileTargets, todayTiles, tomorrowLabel, weekNumbers, weekTiles, workWeekOf,
  type Facts, type Target,
} from "./targets";
import { pillOf, reportInnerHtml, reportSubject, reportText, targetGroup, targetLine, type ReportData } from "./report-email";
import { validateReasonsReply } from "./ask-ai";
import { AREAS } from "@/lib/work/lanes";

// Friday, Nov 6, 2026 (the week of Mon Nov 2 to Fri Nov 6).
const FRI = "2026-11-06";
const WED = "2026-11-04";
const targets: Target[] = DEFAULT_TARGETS.map((t, i) => ({ ...t, id: `t${i + 1}` }));
const byName = (name: string) => targets.find((t) => t.name === name)!;

/** A week: screened listings on four days, outreach 4 of 10, two broker contacts, one late follow-up, two moves, no focus done. */
const facts: Facts = {
  screened: [
    ...["2026-11-02", "2026-11-02", "2026-11-02", "2026-11-02", "2026-11-02"].map((on, i) => ({ on, outcome: i === 4 ? ("interested" as const) : ("passed" as const), name: `L${i}`, reason: i === 4 ? null : "Too small" })),
    { on: "2026-11-03", outcome: "passed", name: "Tue 1", reason: "Retail" },
    { on: "2026-11-03", outcome: "passed", name: "Tue 2", reason: "Retail" },
    ...[1, 2, 3, 4].map((i) => ({ on: "2026-11-04", outcome: "passed" as const, name: `Wed ${i}`, reason: "Too small" })),
    ...[1, 2, 3, 4, 5].map((i) => ({ on: "2026-11-05", outcome: "passed" as const, name: `Thu ${i}`, reason: "Location" })),
    { on: FRI, outcome: "passed", name: "Fri 1", reason: "Too small" },
    { on: FRI, outcome: "passed", name: "Fri 2", reason: "Retail" },
    { on: FRI, outcome: "interested", name: "Industrial Filtration Distributor", reason: null },
    // Last week: 25 (met every day).
    ...["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30"].flatMap((on) => [1, 2, 3, 4, 5].map((i) => ({ on, outcome: "passed" as const, name: `LW ${on} ${i}`, reason: "Too small" }))),
  ],
  moves: [
    { on: FRI, name: "Dalton Services", from: "CIM review", to: "Seller call", keyFinding: "70% of revenue is recurring maintenance contracts", lane: "Deals" },
    { on: "2026-11-04", name: "Meridian Industrial Coatings", from: "Seller call", to: "Diligence", keyFinding: null, lane: "Deals" },
    { on: "2026-11-02", name: "BrightPath Home Care", from: "Interested", to: "NDA signed", keyFinding: null, lane: "Deals" },
    { on: "2026-10-29", name: "Pinecrest Landscaping", from: "Diligence", to: "IOI or LOI", keyFinding: null, lane: "Deals" },
  ],
  comms: [
    { on: FRI, method: "call", contactId: "p1", contactName: "Priya Natarajan", broker: false },
    { on: FRI, method: "call", contactId: "b1", contactName: "Carla Jenkins", broker: true },
    { on: FRI, method: "email", contactId: "p2", contactName: "Tom Baker", broker: false },
    { on: FRI, method: "email", contactId: null, contactName: null, broker: false },
    { on: "2026-11-03", method: "email", contactId: "b2", contactName: "Rachel Kim", broker: true },
    { on: "2026-11-02", method: "email", contactId: "b2", contactName: "Rachel Kim", broker: true },
    { on: "2026-11-01", method: "email", contactId: "p3", contactName: "Sunday Person", broker: false },
    { on: "2026-10-28", method: "call", contactId: "p4", contactName: "Last Week", broker: false },
  ],
  followUps: [
    { on: FRI, onTime: true, name: "Priya Natarajan" },
    { on: "2026-11-04", onTime: false, name: "Mark Reed" },
    { on: "2026-11-02", onTime: true, name: "Dana Whitfield" },
  ],
  actionsDone: [
    { on: FRI, name: "Meridian Industrial Coatings", label: "Finish the model", area: "Deals" },
    { on: FRI, name: "Dalton Services", label: "Call Carla", area: "Deals" },
    { on: "2026-11-03", name: "BrightPath Home Care", label: "Sign the NDA", area: "Deals" },
  ],
  focusDone: [{ on: "2026-10-29", text: "KarmaKare landing page" }],
  todosDone: [],
};

describe("counting from the facts", () => {
  it("counts listings screened with passed and Interested in the detail", () => {
    const c = countIn("listings_screened", facts, FRI, FRI);
    expect(c.value).toBe(3);
    expect(c.detail).toBe("2 passed (Too small, Retail), 1 Interested: Industrial Filtration Distributor");
    expect(countIn("listings_screened", facts, "2026-11-02", "2026-11-06").value).toBe(19);
  });
  it("counts brokers once each, emails, calls, and outreach (weekend outreach counts too, 2026-11-09)", () => {
    // Bram, 2026-12-04: a broker counts once a day and the week is the sum of its days: Carla on Friday, Rachel on
    // Monday and again on Tuesday.
    expect(countIn("brokers_contacted", facts, "2026-11-02", FRI)).toMatchObject({ value: 3, detail: "Carla Jenkins, Rachel Kim" });
    expect(countIn("brokers_contacted", facts, FRI, FRI)).toMatchObject({ value: 1 });
    expect(countIn("emails_sent", facts, FRI, FRI)).toMatchObject({ value: 2 });
    expect(countIn("calls_logged", facts, FRI, FRI)).toMatchObject({ value: 2, detail: "Priya Natarajan, Carla Jenkins" });
    // The email with no person does not count toward outreach; the Sunday email does (Bram, 2026-11-09).
    // Bram, 2026-12-03: people, not messages, and no brokers: Priya and Tom on Friday, the Sunday person.
    expect(countIn("outreach_contacts", facts, "2026-11-01", FRI).value).toBe(3);
    // The same person twice on one day counts once; on another day, once more (a week is the sum of its days).
    const twice: Facts = { ...EMPTY_FACTS, comms: [{ on: FRI, method: "email", contactId: "p1", contactName: "A", broker: false }, { on: FRI, method: "call", contactId: "p1", contactName: "A", broker: false }, { on: WED, method: "email", contactId: "p1", contactName: "A", broker: false }, { on: FRI, method: "email", contactId: "b1", contactName: "B", broker: true }] };
    expect(countIn("outreach_contacts", twice, FRI, FRI).value).toBe(1);
    expect(countIn("outreach_contacts", twice, WED, FRI).value).toBe(2);
  });
  it("follow-ups on time as a percent, with the late ones named; 100% when none were due", () => {
    expect(countIn("follow_ups_on_time", facts, "2026-11-02", FRI)).toMatchObject({ value: 67, detail: "2 of 3 · one late: Mark Reed", parts: { done: 3, onTime: 2 } });
    expect(countIn("follow_ups_on_time", EMPTY_FACTS, "2026-11-02", FRI)).toMatchObject({ value: 100, detail: "none due" });
  });
  it("deals moved, next actions done, and the Rosara focus", () => {
    expect(countIn("deals_moved", facts, "2026-11-02", FRI)).toMatchObject({ value: 3, detail: "Dalton, Meridian and 1 more" });
    expect(countIn("next_actions_done", facts, FRI, FRI).value).toBe(2);
    expect(countIn("rosara_focus_done", facts, "2026-10-26", "2026-10-30")).toMatchObject({ value: 1, detail: "KarmaKare landing page, done Thursday" });
    expect(countIn("rosara_focus_done", facts, "2026-11-02", FRI).value).toBe(0);
  });
});

describe("judging: weekday versus weekly, the status mark", () => {
  it("judgeDay on a Wednesday judges the weekday targets only; on Friday every target", () => {
    const wed = judgeDay(targets, facts, WED);
    expect(wed.find((j) => j.name === "Listings screened")).toMatchObject({ value: 4, met: false, judged: true, figure: "4 of 5", line: "Per weekday · target 5 · this week 11 of 15" });
    expect(wed.find((j) => j.name === "Network outreach")).toMatchObject({ judged: false, value: 3 });
    expect(askedForReason(wed).map((j) => j.name)).toEqual(["Listings screened"]);
    const fri = judgeDay(targets, facts, FRI);
    expect(fri.filter((j) => j.judged)).toHaveLength(6);
    expect(askedForReason(fri).map((j) => j.name)).toEqual(["Listings screened", "Network outreach"]);
    expect(fri.find((j) => j.name === "Deals moved a stage")).toMatchObject({ met: true, figure: "3 of 2" });
    expect(fri.find((j) => j.name === "Rosara focus done")).toMatchObject({ met: false, figure: "Not yet" });
  });
  it("reasons left: only missed Commitments with an empty box; the status line words", () => {
    const fri = judgeDay(targets, facts, FRI);
    expect(owedReasons(fri, {}).map((j) => j.name)).toEqual(["Listings screened", "Network outreach"]);
    expect(owedReasons(fri, { t1: "Deal work took the block", t3: " " }).map((j) => j.name)).toEqual(["Network outreach"]);
    // The "Before you send" checklist on the report card (hybrid of 2026-11-05).
    expect(sendChecklist(2, "", "Tomorrow").map((i) => `${i.label}: ${i.state} ${i.done}`)).toEqual(["Reasons: 2 left false", "Tomorrow's line: Empty false"]);
    expect(sendChecklist(0, "Monday: the model", "Tomorrow").map((i) => i.state)).toEqual(["Done", "Done"]);
    // Push D: Fridays add the Weekly review, "2 of 3" until all three answers are written; the line is Monday's.
    expect(sendChecklist(0, "", "Monday", 2).map((i) => `${i.label}: ${i.state} ${i.done}`)).toEqual(["Reasons: Done true", "Weekly review: 2 of 3 false", "Monday's line: Empty false"]);
    expect(sendChecklist(0, "x", "Monday", 3)[1]).toMatchObject({ key: "review", state: "Done", done: true });
    // Push J (2026-11-23): Listings reviewed, before the tomorrow line; 0 entered counts as done.
    expect(sendChecklist(null, "x", "Tomorrow", null, "o", { entered: false, total: 0 }).map((i) => `${i.label}: ${i.state} ${i.done}`)).toEqual(["Opening: Done true", "Listings reviewed: Not entered yet false", "Tomorrow's line: Done true"]);
    expect(sendChecklist(null, "x", "Tomorrow", null, "o", { entered: true, total: 0 })[1]).toMatchObject({ key: "reviewed", state: "0 entered", done: true });
    expect(noReasonText(2, "Jake")).toBe('2 commitments have no reason yet. Jake sees "(reason still to give)".');
    expect(noReasonText(1, "Jake")).toMatch(/^1 commitment has no reason yet/);
  });
});

describe("reasons owed from a skipped day", () => {
  const judged = judgeDay(targets, facts, WED);
  const missedCommit = judged.find((j) => j.judged && !j.met && j.commitment) ?? { ...judged[0], judged: true, met: false, commitment: true };
  const list = [missedCommit, ...judged.filter((j) => j.targetId !== missedCommit.targetId)];
  it("are asked on the next End of day only: the last closed day must be the skipped one", () => {
    expect(owedFromLastClosed(null)).toBeNull();
    // 2026-11-08: a day sent without its reasons owes them too (the report sends itself at the send time).
    expect(owedFromLastClosed({ day: WED, status: "sent", judged: list, reasons: {} })?.day).toBe(WED);
    const owed = owedFromLastClosed({ day: WED, status: "skipped", judged: list, reasons: {} });
    expect(owed?.day).toBe(WED);
    expect(owed?.items.map((j) => j.targetId)).toContain(missedCommit.targetId);
  });
  it("a reason already given on the skipped day is not asked again", () => {
    expect(owedFromLastClosed({ day: WED, status: "skipped", judged: [missedCommit], reasons: { [missedCommit.targetId]: "Travel day" } })).toBeNull();
  });
});

describe("the strip, the figures, Past weeks, Most missed", () => {
  it("targetView: Today and This week for a weekday target, This week and Last week for a weekly one", () => {
    const v = targetView(byName("Listings screened"), facts, FRI);
    expect(v.figures.map((f) => `${f.label} ${f.value}`)).toEqual(["Today 3 of 5", "This week 19 of 25"]);
    expect(v.mark).toBe("now");
    const w = targetView(byName("Network outreach"), facts, FRI);
    expect(w.figures.map((f) => `${f.label} ${f.value} ${f.tone}`)).toEqual(["This week 3 of 10 plain", "Last week 1 of 10 missed"]);
    expect(targetView(byName("Network outreach"), facts, FRI, { judgedToday: true }).mark).toBe("missed");
    expect(targetView(byName("Deals moved a stage"), facts, FRI).mark).toBe("met");
  });
  it("counted days shrink on a skipped day; targets met this week", () => {
    expect(countedDays(FRI, [])).toBe(5);
    expect(countedDays(WED, [])).toBe(3);
    expect(countedDays(FRI, ["2026-11-03"])).toBe(4);
    expect(metThisWeek(targets, facts, FRI)).toMatchObject({ met: 1, total: 6, names: ["Deals moved a stage"] });
  });
  it("past weeks and Most missed", () => {
    const past = pastWeeks(targets, facts, FRI);
    expect(past).toHaveLength(4);
    expect(past[0].weekStart).toBe("2026-10-26");
    expect(past[0].met).toBe(3);
    expect(past[0].missed.map((m) => `${m.name} ${m.figure}`)).toEqual(["Brokers contacted 0 of 5", "Network outreach 1 of 10", "Deals moved a stage 1 of 2"]);
    expect(judgeWeek(targets, facts, "2026-10-26").missed.some((m) => m.name === "Rosara focus done")).toBe(false);
    expect(mostMissed(targets, facts, FRI)).toMatchObject({ name: "Brokers contacted", n: 7, of: 7 });
  });
});
describe("the Home tile lines", () => {
  it("picks the commitments first, at most three, with the right words", () => {
    expect(tileTargets(targets).map((t) => t.name)).toEqual(["Listings screened", "Network outreach", "Brokers contacted"]);
    expect(tileTargetLine(byName("Listings screened"), 3, FRI)).toBe("Commitment · 2 to go before 5:30");
    expect(tileTargetLine(byName("Network outreach"), 4, FRI)).toBe("Commitment · judged tonight, it is Friday");
    expect(tileTargetLine(byName("Network outreach"), 4, WED)).toBe("Commitment · 6 to go this week");
    expect(tileTargetLine(byName("Deals moved a stage"), 3, WED)).toBe("met");
    expect(tileEodLine(2, "", "open", null, "Monday")).toBe("Reasons (2 left), then approve and send");
    expect(tileEodLine(0, "", "open", null, "Tomorrow")).toBe("Tomorrow's line is empty; then approve and send");
    expect(tileEodLine(0, "x", "open", null, "Tomorrow")).toBe("Reasons done; approve and send");
    expect(tileEodLine(0, "x", "sent", null, "Monday")).toBe("Approved by you. Next report Monday at 5:30.");
    expect(tileEodLine(1, "x", "skipped", "travel day", "Tomorrow")).toBe("Skipped: travel day. Any reason still owed is asked tomorrow.");
    expect(tomorrowLabel(FRI)).toBe("Monday");
    expect(tomorrowLabel(WED)).toBe("Tomorrow");
  });
});

describe("the report's numbers and the email", () => {
  const waits = [
    { name: "Summit Logistics Group", days: 11, who: "Mark Reed", what: "Seller call date", since: "2026-10-26" },
    { name: "Pinecrest Landscaping", days: 6, who: "Dana Whitfield", what: "The LOI answer", since: "2026-10-31" },
    { name: "Oakline Dental Lab", days: 2, who: "Luis Ortega", what: "The CIM", since: "2026-11-04" },
  ];
  const n = dayNumbers(facts, FRI, waits, 5);
  it("the Today tiles follow the targets (a bar only where a per-weekday target exists)", () => {
    const tiles = todayTiles(n, targets);
    expect(tiles.map((t) => `${t.label} ${t.value}${t.small ? ` ${t.small}` : ""} ${t.status}`)).toEqual(["Listings screened 3 of 5 missed", "Deals moved 1 neutral", "Next actions done 2 neutral", "Calls 2 neutral", "Emails 2 neutral", "Network outreach 2 missed"]);
    expect(tiles[5].note).toBe("3 of 10 this week");
    expect(n.waits.map((w) => w.name)).toEqual(["Summit Logistics Group", "Pinecrest Landscaping"]);
  });
  it("the week tiles and the deals bullets", () => {
    const w = weekNumbers(targets, facts, workWeekOf(FRI), waits);
    const last = weekNumbers(targets, facts, { start: "2026-10-26", end: "2026-10-30" }, waits);
    const tiles = weekTiles(w, last);
    expect(tiles.map((t) => `${t.label} ${t.value}${t.small ? ` ${t.small}` : ""}`)).toEqual(["Targets met 1 of 6", "Deals moved 3", "Listings screened 19", "Network outreach 3 of 10", "Follow-ups on time 67%", "Days waiting on brokers 6.3"]);
    expect(tiles[0].note).toBe("Missed: Listings, Brokers and 3 more");
    expect(tiles[1].note).toBe("Dalton, Meridian and 1 more");
    expect(tiles[5].note).toBe("3 open waits · Summit 11 days");
    expect(n.waits.map((w) => `${w.name} ${w.days}`)).toEqual(["Summit Logistics Group 11", "Pinecrest Landscaping 6"]);
  });
  it("the pill, the target lines, and the summary", () => {
    const fri = judgeDay(targets, facts, FRI);
    expect(pillOf(fri, true)).toEqual({ text: "1 of 6 targets met", status: "missed" });
    const wed = judgeDay(targets, facts, WED);
    expect(pillOf(wed, false)).toEqual({ text: "Listings screened missed", status: "missed" });
    expect(targetLine(fri[0], 19)).toBe("Listings screened: 3 of 5 today, 19 of 25 this week");
    // Mid-week the week's number is the days counted so far (as on Targets): Wednesday, 3 days.
    expect(targetLine(fri[0], 11, countedDays(WED, []))).toBe("Listings screened: 3 of 5 today, 11 of 15 this week");
    expect(targetLine(fri.find((j) => j.name === "Rosara focus done")!, null)).toBe("Rosara focus: not done");
    expect(reportSummary(fri, n, true)).toBe("1 of 6 targets met · Dalton to Seller call · Priya Natarajan and Carla Jenkins contacted · the week added");
    expect(reportSummary(wed, dayNumbers(facts, WED, waits, 5), false)).toBe("Listings screened 4 of 5 · Meridian to Diligence");
  });
  it("the email: the layout the app sends, the reasons as child lines, the text part", () => {
    const d: ReportData = {
      partnerName: "Jake Morgan", partnerFirst: "Jake", dateLong: "Friday, Nov 6, 2026", dateShort: "Friday, Nov 6", withWeek: true,
      pill: { text: "1 of 6 targets met", status: "missed" },
      today: todayTiles(n, targets),
      targets: [
        { id: "t1", group: "missed", text: "Listings screened: 3 of 5 today, 19 of 25 this week", commitment: true, asks: true, reason: "Deal work filled the block" },
        { id: "t5", group: "met", text: "Deals moved a stage: 3 of 2", commitment: false, asks: false, reason: null },
        { id: "t3", group: "missed", text: "Network outreach: 5 of 10", commitment: true, asks: true, reason: null },
      ],
      owed: { dayWord: "Wednesday", items: [{ id: "t1", text: "Listings screened: 2 of 5", reason: "travel day" }] },
      waits: [{ id: "d1", name: "Summit Logistics Group", days: 11, who: "Mark Reed" }],
      threshold: 5,
      deals: [],
      jobs: [],
      period: "this week",
      week: { label: "The week, Nov 2 to 6", tiles: weekTiles(weekNumbers(targets, facts, workWeekOf(FRI), waits), null) },
      tomorrow: { label: "Monday", text: "Monday: finish the Meridian model before 10" },
    };
    d.signName = "Bram";
    const html = reportInnerHtml(d);
    expect(html).toContain("Daily report, with the week");
    expect(html).toContain("Hey Jake,");
    expect(html).toContain("It is Friday, so the week is at the end.");
    expect(html).toContain("Commitment. Reason: Deal work filled the block");
    expect(html).toContain("(still to give)");
    expect(html).toContain("Owed from Wednesday");
    expect(html).toContain("Commitment. Reason: travel day");
    expect(html).toContain("Nothing is required from you. Reply to this email if you want to talk.");
    expect(html).toContain("Thank you,<br>Bram");
    expect(html).toContain("The week, Nov 2 to 6");
    expect(html).not.toMatch(/<script|<style|<img/i);
    expect(html).not.toMatch(/#b8862b|#7a5714|#fbf4e2/i);
    expect(reportSubject(d)).toBe("Daily report with the week: Friday, Nov 6, 2026");
    const text = reportText(d);
    expect(text).toContain("TODAY\n- Listings screened: 3 of 5 (2 passed (Too small, Retail), 1 Interested: Industrial Filtration Distributor)");
    expect(text).toContain("Missed\n  - Listings screened: 3 of 5 today, 19 of 25 this week\n    - Commitment. Reason: Deal work filled the block");
    expect(text).toContain("Waiting on brokers 5+ days\n  - Summit Logistics Group: 11 days, Mark Reed");
    expect(text).toContain("MONDAY\n| Monday: finish the Meridian model before 10");
    expect(text).toMatch(/Thank you,\nBram$/);
    // Fix list item 10: with no Name in Settings, "Thank you," closes the email alone.
    expect(reportInnerHtml({ ...d, signName: null })).toContain(">Thank you,</p>");
    expect(reportText({ ...d, signName: null })).toMatch(/Thank you,$/);
  });
});

describe("the AI reasons reply", () => {
  const asked = judgeDay(targets, facts, FRI).filter((j) => j.judged && !j.met && j.commitment);
  it("matches by id, by name, or in order; drops empty lines and extras", () => {
    const r = validateReasonsReply({ reasons: [{ target_id: "t3", reason: "Deal work filled Wednesday to Friday" }, { name: "Listings screened", reason: " The CIM review took the block. " }, { reason: "extra" }] }, asked);
    expect(r.ok && r.value).toEqual([{ targetId: "t3", name: "Network outreach", reason: "Deal work filled Wednesday to Friday" }, { targetId: "t1", name: "Listings screened", reason: "The CIM review took the block." }]);
    const plain = validateReasonsReply({ items: ["First line", "Second line"] }, asked);
    expect(plain.ok && plain.value.map((d) => d.targetId)).toEqual(["t1", "t3"]);
    expect(validateReasonsReply({ reasons: [] }, asked).ok).toBe(false);
    expect(validateReasonsReply("no", asked).ok).toBe(false);
  });
});

describe("Edit batch C: the target pill, what a target counts, exceeded reads met, the Today strip", () => {
  it("a figure over its target is met (14 of 10 is right, not capped)", () => {
    const busy: Facts = { ...facts, comms: Array.from({ length: 14 }, (_, i) => ({ on: "2026-11-03", method: "email", contactId: `x${i}`, contactName: `X ${i}`, broker: false })) };
    const w = targetView(byName("Network outreach"), busy, FRI);
    expect(w.figures[0]).toMatchObject({ value: "14 of 10", tone: "met" });
    expect(w.mark).toBe("met");
  });
  it("the Today strip: six figures in order with their words, each with the items behind it", () => {
    const n = dayNumbers(facts, FRI, [{ name: "Summit Logistics Group", days: 11, who: "Mark Reed", what: "A seller call", since: "Oct 26" }, { name: "Oakline Dental Lab", days: 2, who: null, what: "The CIM", since: null }], 5);
    expect(todayStrip(n, 5).map((p) => `${p.value} ${p.words}${p.detail ? `: ${p.detail}` : ""}`)).toEqual(["3 screened", "1 moved", "2 calls and meetings", "2 emails", "2 next actions done: Deals 2", "0 to-dos done", "1 waiting 5+ days"]);
    expect(n.screenedList.map((x) => `${x.name} ${x.outcome} ${x.reason ?? ""}`.trim())).toEqual(["Fri 1 passed Too small", "Fri 2 passed Retail", "Industrial Filtration Distributor interested"]);
    expect(n.contactsList.filter((c) => c.kind === "call").map((c) => c.name)).toEqual(["Priya Natarajan", "Carla Jenkins"]);
    expect(n.contactsList.filter((c) => c.kind === "email").map((c) => c.name)).toEqual(["Tom Baker", "Someone not on Contacts"]);
    expect(n.actionsDoneList).toEqual([{ name: "Meridian Industrial Coatings", label: "Finish the model", area: "Deals", href: null }, { name: "Dalton Services", label: "Call Carla", area: "Deals", href: null }]);
    const one = dayNumbers({ ...EMPTY_FACTS, comms: [{ on: FRI, method: "call", contactId: "p1", contactName: "A", broker: false }] }, FRI, [], 5);
    expect(todayStrip(one, 5).find((p) => p.key === "calls")!.words).toBe("call or meeting");
    // Calls and meetings (2026-11-16): the split shows when there was a meeting.
    const met = dayNumbers({ ...EMPTY_FACTS, comms: [{ on: FRI, method: "call", contactId: "p1", contactName: "A", broker: false }, { on: FRI, method: "meeting", contactId: "p2", contactName: "B", broker: false }] }, FRI, [], 5);
    const part = todayStrip(met, 5).find((p) => p.key === "calls")!;
    expect(`${part.value} ${part.words}: ${part.detail}`).toBe("2 calls and meetings: 1 call · 1 meeting");
    // A wait of exactly the threshold counts in "5+ days"; one day under does not.
    const edge = dayNumbers(EMPTY_FACTS, FRI, [{ name: "At five", days: 5, who: null, what: null, since: null }, { name: "At four", days: 4, who: null, what: null, since: null }], 5);
    expect(edge.waits.map((w) => w.name)).toEqual(["At five"]);
  });
});

describe("Push E2, item 5: the Today line splits next actions done by area, adds to-dos done, and counts people waited on", () => {
  const busy: Facts = {
    ...EMPTY_FACTS,
    actionsDone: [
      { on: FRI, name: "Dalton Services", label: "Review the CIM", area: "Deals" },
      { on: FRI, name: "KarmaKare", label: "Ship the landing page", area: "Rosara" },
      { on: FRI, name: "Meridian Industrial Coatings", label: "Finish the model", area: "Deals" },
      { on: FRI, name: "Harbor Home Health", label: "Send the thank-you", area: "Job search" },
      { on: FRI, name: "GA Home Care Association", label: "Send the scope", area: "Consulting" },
      { on: WED, name: "Older", label: "Not today", area: "Contacts" },
    ],
    todosDone: [{ on: FRI, text: "Renew the car registration" }, { on: FRI, text: "Call the dentist" }, { on: WED, text: "Not today" }],
  };
  it("5 next actions done: Deals 2 · Rosara 1 · Job search 1 · Consulting 1, in the Area selector's order, and 2 to-dos done", () => {
    const n = dayNumbers(busy, FRI, [], 5);
    const strip = todayStrip(n, 5);
    const done = strip.find((p) => p.key === "done")!;
    expect(`${done.value} ${done.words}: ${done.detail}`).toBe("5 next actions done: Deals 2 · Rosara 1 · Job search 1 · Consulting 1");
    const todos = strip.find((p) => p.key === "todos")!;
    expect(`${todos.value} ${todos.words}`).toBe("2 to-dos done");
    expect(n.todosDone.list).toEqual(["Renew the car registration", "Call the dentist"]);
    expect(strip.map((p) => p.key)).toEqual(["screened", "moved", "calls", "emails", "done", "todos", "waits"]);
  });
  it("0 next actions done keeps no split; one to-do reads to-do done", () => {
    const n = dayNumbers({ ...EMPTY_FACTS, todosDone: [{ on: FRI, text: "One" }] }, FRI, [], 5);
    const strip = todayStrip(n, 5);
    expect(strip.find((p) => p.key === "done")).toMatchObject({ value: 0, words: "next actions done", detail: null });
    expect(strip.find((p) => p.key === "todos")!.words).toBe("to-do done");
  });
  it("the area names are the Area selector's", () => {
    expect([...DONE_AREAS]).toEqual(AREAS.filter((a) => a.value !== "todos" && a.value !== "tasks").map((a) => a.label));
  });
  it("waiting 5+ days counts deals and people, longest first; the deals alone stay for the report", () => {
    const deals = [{ name: "Summit Logistics Group", days: 11, who: "Mark Reed", what: "A seller call", since: "Oct 26" }, { name: "Oakline Dental Lab", days: 2, who: null, what: "The CIM", since: null }];
    const people = [{ name: "Priya Natarajan", days: 6, who: null, what: "Two intros", since: "Oct 30" }, { name: "Kevin O'Brien", days: 1, who: null, what: "A letter", since: null }];
    const n = dayNumbers(EMPTY_FACTS, FRI, deals, 5, people);
    expect(n.waits.map((w) => `${w.name} ${w.kind}`)).toEqual(["Summit Logistics Group deal", "Priya Natarajan person"]);
    expect(todayStrip(n, 5).find((p) => p.key === "waits")!.value).toBe(2);
    expect(n.allWaits.map((w) => w.name)).toEqual(["Summit Logistics Group", "Oakline Dental Lab"]);
  });
  it("edits of Nov 5: with every wait given, '5+ days' counts waits, not deals or people (a deal with two such waits counts 2)", () => {
    const deals = [{ name: "Summit Logistics Group", days: 11, who: "Mark Reed", what: "A seller call; Three years of tax returns", since: "Oct 26" }];
    const each = [
      { name: "Summit Logistics Group", days: 11, who: "Mark Reed", what: "A seller call", since: "Oct 26", kind: "deal" as const, href: "/work/deals/s1" },
      { name: "Summit Logistics Group", days: 6, who: "Mark Reed", what: "Three years of tax returns", since: "Oct 31", kind: "deal" as const, href: "/work/deals/s1" },
      { name: "Summit Logistics Group", days: 1, who: "Mark Reed", what: "The CIM", since: "Nov 5", kind: "deal" as const, href: "/work/deals/s1" },
      { name: "Priya Natarajan", days: 7, who: null, what: "Two intros", since: "Oct 30", kind: "person" as const, href: "/work/people/p1" },
    ];
    const n = dayNumbers(EMPTY_FACTS, FRI, deals, 5, [], each);
    expect(n.waits.map((w) => `${w.name}: ${w.what} ${w.days} ${w.href}`)).toEqual(["Summit Logistics Group: A seller call 11 /work/deals/s1", "Priya Natarajan: Two intros 7 /work/people/p1", "Summit Logistics Group: Three years of tax returns 6 /work/deals/s1"]);
    expect(todayStrip(n, 5).find((p) => p.key === "waits")!.value).toBe(3);
    // The report's broker section still reads one entry per deal.
    expect(n.allWaits).toHaveLength(1);
  });
});

describe("Edit batch C round 2: a weekly target is Met as soon as it is reached", () => {
  it("judgedMark: met when reached (even midweek), missed only once judged below, under way otherwise", () => {
    expect(judgedMark({ met: true, judged: false })).toBe("met");
    expect(judgedMark({ met: true, judged: true })).toBe("met");
    expect(judgedMark({ met: false, judged: false })).toBe("now");
    expect(judgedMark({ met: false, judged: true })).toBe("missed");
    expect(MARK_WORD[judgedMark({ met: true, judged: false })]).toBe("Met");
  });
  it("on a Wednesday End of day a per-week target already reached reads Met; one below reads Under way", () => {
    const wed = judgeDay(targets, facts, WED);
    const moved = wed.find((j) => j.name === "Deals moved a stage")!;
    // The week counts every move of the week (the fixture also holds Friday's): over its target before Friday.
    expect(moved).toMatchObject({ judged: false, met: true, figure: "3 of 2" });
    expect(judgedMark(moved)).toBe("met");
    const outreach = wed.find((j) => j.name === "Network outreach")!;
    expect(judgedMark(outreach)).toBe("now");
    const fri = judgeDay(targets, facts, FRI);
    expect(judgedMark(fri.find((j) => j.name === "Network outreach")!)).toBe("missed");
  });
  it("the report's target groups say Met for a weekly target reached midweek", () => {
    const wed = judgeDay(targets, facts, WED);
    const data: ReportData = {
      partnerName: "Jake Morgan", partnerFirst: "Jake", dateLong: "Wednesday, Nov 4, 2026", dateShort: "Wednesday, Nov 4", withWeek: false,
      pill: { text: "x", status: "neutral" }, today: [], owed: null, waits: [], threshold: 5, deals: [], jobs: [], period: "today", week: null, tomorrow: { label: "Tomorrow", text: null },
      targets: wed.map((j) => ({ id: j.targetId, group: targetGroup(j), text: targetLine(j, null), commitment: j.commitment, asks: j.judged && !j.met && j.commitment, reason: null })),
    };
    const text = reportText(data);
    expect(text).toMatch(/Met\n(  - .*\n)*  - Deals moved a stage: 3 of 2/);
    expect(text).toMatch(/Under way\n(  - .*\n)*  - Network outreach/);
    expect(reportInnerHtml(data)).toContain("Deals moved a stage: 3 of 2");
  });
  it("the Targets row: the mark is Met midweek once the week's count reaches the target", () => {
    expect(targetView(byName("Deals moved a stage"), facts, WED).mark).toBe("met");
    expect(targetView(byName("Network outreach"), facts, WED).mark).toBe("now");
  });
});

describe("Edit batch C round 2: Reports regrouped", () => {
  const week = workWeekOf(FRI);
  it("Most missed this week: the target furthest below its target; none when all are met", () => {
    const m = mostMissedIn(targets, facts, week, FRI);
    expect(m).not.toBeNull();
    expect(m!.share).toBeLessThan(1);
    // Rosara focus done (0 of 1) is the furthest behind.
    expect(m!.name).toBe("Rosara focus done");
    expect(mostMissedIn([byName("Deals moved a stage")], facts, week, FRI)).toBeNull();
  });
  it("Most missed over a month: the target missed in most judged weeks", () => {
    const m = mostMissedIn(targets, facts, { start: "2026-11-01", end: FRI }, "2026-11-30", [], true);
    expect(m?.weeks?.of).toBeGreaterThan(0);
    expect(m?.figure).toMatch(/ of \d+ weeks$/);
  });
  it("six tiles: no Targets met, Most missed last, nothing that the cards list (no names in the notes)", () => {
    const w = weekNumbers(targets, facts, week, [{ name: "Dalton Services", who: "Carla", what: "the CIM", since: "Oct 30", days: 6 }], [], FRI);
    const last = weekNumbers(targets, facts, { start: "2026-10-26", end: "2026-10-30" }, [], []);
    const tiles = reportTiles(w, last, mostMissedIn(targets, facts, week, FRI), { label: "Most missed this week", open: true });
    expect(tiles.map((t) => t.label)).toEqual(["Deals moved", "Listings screened", "Network outreach", "Follow-ups on time", "Days waiting on brokers", "Most missed this week"]);
    expect(tiles.find((t) => t.label === "Deals moved")!.note).toBe("Last week 1");
    expect(tiles.some((t) => /Dalton|Meridian|BrightPath|Mark Reed|Priya/.test(t.note))).toBe(false);
    expect(tiles.find((t) => t.label === "Follow-ups on time")!.note).toBe("2 of 3 on time");
    expect(tiles[5]).toMatchObject({ value: "Rosara focus", note: "Furthest behind so far", status: "neutral" });
    // While the week is open nothing reads as missed.
    expect(tiles.some((t) => t.status === "missed")).toBe(false);
    const closed = reportTiles(w, last, null, { label: "Most missed last week", open: false });
    expect(closed[5]).toMatchObject({ value: "None", note: "Every target met", status: "met" });
  });
});

describe("Push E2, item 5: the area of each next action done, from the rows", () => {
  it("events and tasks on records count in their record's area; personal to-dos count apart", async () => {
    const { buildFacts } = await import("./facts");
    const { facts } = buildFacts({
      items: [{ id: "d1", name: "Dalton Services", pipeline_id: "acq" }, { id: "j1", name: "Harbor Home Health", pipeline_id: "job" }],
      history: [],
      comms: [],
      events: [
        { kind: "next_action_done", record_type: "pipeline_items", record_id: "d1", label: "Dalton Services", happened_on: FRI, meta: { action: "Review the CIM" } },
        { kind: "next_action_done", record_type: "pipeline_items", record_id: "gone", label: "A consulting item", happened_on: FRI, meta: { action: "Send the scope", kind: "consulting" } },
        { kind: "next_action_done", record_type: "projects", record_id: "p1", label: "KarmaKare", happened_on: FRI, meta: { action: "Ship it" } },
      ],
      people: [{ id: "c1", name: "Priya Natarajan" }],
      tasks: [
        { text: "Send the thank-you", done_at: `${FRI}T15:00:00Z`, record_type: "pipeline_items", record_id: "j1" },
        { text: "Ask for the intro", done_at: `${FRI}T16:00:00Z`, record_type: "contacts", record_id: "c1" },
        { text: "Renew the registration", done_at: `${FRI}T17:00:00Z`, record_type: null, record_id: null },
        { text: "Too old", done_at: "2026-09-01T17:00:00Z", record_type: null, record_id: null },
      ],
      stageById: {},
      laneOf: { acq: "Deals", job: "Job search" },
      since: "2026-10-01",
      local: (ts) => ts.slice(0, 10),
    });
    expect(facts.actionsDone.map((a) => `${a.area}: ${a.name}, ${a.label}`)).toEqual(["Deals: Dalton Services, Review the CIM", "Consulting: A consulting item, Send the scope", "Rosara: KarmaKare, Ship it", "Job search: Harbor Home Health, Send the thank-you", "Contacts: Priya Natarajan, Ask for the intro"]);
    expect(facts.todosDone).toEqual([{ on: FRI, text: "Renew the registration" }]);
    expect(todayStrip(dayNumbers(facts, FRI, [], 5), 5).find((p) => p.key === "done")!.detail).toBe("Deals 1 · Contacts 1 · Rosara 1 · Job search 1 · Consulting 1");
    // Edits of Nov 5 (item 4): each next action done links to its record.
    expect(facts.actionsDone.map((a) => a.href)).toEqual(["/work/deals/d1", "/work/consulting/gone", "/work/rosara/p1", "/work/jobs/j1", "/work/people/c1"]);
  });
});

describe("Item 2 of 2026-11-05: a follow-up marked Done on Contacts is also a next action done", () => {
  it("counts under Contacts in next actions done, the target, and the report's tile, still counts toward Follow-ups on time, and one Done counts once", async () => {
    const { buildFacts } = await import("./facts");
    const { facts } = buildFacts({
      items: [{ id: "d1", name: "Dalton Services", pipeline_id: "acq" }],
      history: [],
      comms: [],
      events: [
        { kind: "next_action_done", record_type: "pipeline_items", record_id: "d1", label: "Dalton Services", happened_on: FRI, meta: { action: "Review the CIM" } },
        { kind: "follow_up_done", record_type: "contacts", record_id: "c1", label: "Priya Natarajan", happened_on: FRI, on_time: true, meta: { due: FRI, what: "Ask for the two intros" } },
        // The same Done recorded twice: one next action done, two follow-ups (as before).
        { kind: "follow_up_done", record_type: "contacts", record_id: "c1", label: "Priya Natarajan", happened_on: FRI, on_time: true, meta: { due: FRI, what: "Ask for the two intros" } },
        // A follow-up with no note reads "Follow up"; a late one still counts as done.
        { kind: "follow_up_done", record_type: "contacts", record_id: "c2", label: "Mark Reed", happened_on: FRI, on_time: false, meta: { due: WED, what: null } },
      ],
      people: [{ id: "c1", name: "Priya Natarajan" }, { id: "c2", name: "Mark Reed" }],
      stageById: {},
      laneOf: { acq: "Deals" },
      since: "2026-10-01",
      local: (ts) => ts.slice(0, 10),
    });
    expect(facts.actionsDone.map((a) => `${a.area}: ${a.name}, ${a.label}, ${a.href}`)).toEqual(["Deals: Dalton Services, Review the CIM, /work/deals/d1", "Contacts: Priya Natarajan, Ask for the two intros, /work/people/c1", "Contacts: Mark Reed, Follow up, /work/people/c2"]);
    // Follow-ups on time still counts every follow-up Done.
    expect(countIn("follow_ups_on_time", facts, FRI, FRI).parts).toEqual({ done: 3, onTime: 2 });
    // The End of day Today figure, its area split (the Area selector's order), the target, and the report's tile agree.
    const n = dayNumbers(facts, FRI, [], 5);
    const done = todayStrip(n, 5).find((p) => p.key === "done")!;
    expect([done.value, done.detail]).toEqual([3, "Deals 1 · Contacts 2"]);
    expect(countIn("next_actions_done", facts, FRI, FRI).value).toBe(3);
    expect(todayTiles(n, targets).find((t) => t.label === "Next actions done")!.value).toBe("3");
  });

  it("does not count a follow-up Done again when a next action done on the same person, day, and action is recorded", async () => {
    const { buildFacts } = await import("./facts");
    const { facts } = buildFacts({
      items: [],
      history: [],
      comms: [],
      events: [
        { kind: "follow_up_done", record_type: "contacts", record_id: "c1", label: "Priya Natarajan", happened_on: FRI, on_time: true, meta: { what: "Ask for the two intros" } },
        { kind: "next_action_done", record_type: "contacts", record_id: "c1", label: "Priya Natarajan", happened_on: FRI, meta: { action: "Ask for the two intros" } },
        // The same person on another day counts again.
        { kind: "follow_up_done", record_type: "contacts", record_id: "c1", label: "Priya Natarajan", happened_on: WED, on_time: true, meta: { what: "Ask for the two intros" } },
      ],
      people: [{ id: "c1", name: "Priya Natarajan" }],
      stageById: {},
      laneOf: {},
      since: "2026-10-01",
      local: (ts) => ts.slice(0, 10),
    });
    expect(facts.actionsDone.map((a) => `${a.on} ${a.area}`)).toEqual([`${FRI} Contacts`, `${WED} Contacts`]);
    expect(facts.followUps).toHaveLength(2);
  });
});

describe("Edits of Nov 5, item 4: every End of day panel row links to its record", () => {
  it("screened to the listing or deal, moves to the record, emails to the deal they were on or the person, calls to the person", async () => {
    const { buildFacts } = await import("./facts");
    const { facts } = buildFacts({
      items: [{ id: "d1", name: "Dalton Services", pipeline_id: "acq" }, { id: "l1", name: "Lakeside Car Wash", pipeline_id: "acq", pass_reason: null }, { id: "j1", name: "Harbor Home Health", pipeline_id: "job" }],
      history: [
        { item_id: "l1", stage_id: "passed", entered_at: `${FRI}T10:00:00Z` },
        { item_id: "d1", stage_id: "interested", entered_at: `${WED}T10:00:00Z` },
        { item_id: "d1", stage_id: "nda", entered_at: `${FRI}T11:00:00Z` },
        { item_id: "j1", stage_id: "contact", entered_at: `${WED}T10:00:00Z` },
        { item_id: "j1", stage_id: "talk", entered_at: `${FRI}T11:00:00Z` },
      ],
      comms: [
        { occurred_at: `${FRI}T12:00:00Z`, method: "email", direction: "outgoing", contact_id: "c1", pipeline_item_id: "d1" },
        { occurred_at: `${FRI}T13:00:00Z`, method: "email", direction: "outgoing", contact_id: "c1", pipeline_item_id: "j1" },
        { occurred_at: `${FRI}T14:00:00Z`, method: "call", direction: "outgoing", contact_id: "c1", pipeline_item_id: "d1" },
        { occurred_at: `${FRI}T15:00:00Z`, method: "email", direction: "outgoing", contact_id: null, pipeline_item_id: null },
      ],
      events: [],
      people: [{ id: "c1", name: "Rachel Kim" }],
      stageById: { passed: { name: "Passed", outcome: "lost" }, interested: { name: "Interested", outcome: "open" }, nda: { name: "NDA signed", outcome: "open" }, contact: { name: "Lead", outcome: "open" }, talk: { name: "Applied", outcome: "open" } },
      laneOf: { acq: "Deals", job: "Job search" },
      since: "2026-10-01",
      local: (ts) => ts.slice(0, 10),
    });
    const n = dayNumbers(facts, FRI, [], 5);
    expect(n.screenedList.map((x) => `${x.name} ${x.href}`)).toEqual(["Lakeside Car Wash /work/deals/l1"]);
    expect(n.moves.map((m) => `${m.name} ${m.href}`)).toEqual(["Dalton Services /work/deals/d1", "Harbor Home Health /work/jobs/j1"]);
    expect(n.contactsList.map((c) => `${c.kind} ${c.href}`)).toEqual(["email /work/deals/d1", "email /work/people/c1", "call /work/people/c1", "email null"]);
  });
});

describe("Counting starts on (Bram, 2026-11-09): days before it are not counted, weeks that ended before it are not judged", () => {
  // Counting starts on Monday, Nov 2: the weeks before it (Oct 26 and earlier) are left out.
  const from: Facts = { ...facts, from: "2026-11-02" };
  it("the weekly strip shows the earlier weeks grey and judges none of them; Last week reads a dash", () => {
    const v = targetView(byName("Network outreach"), from, FRI);
    expect(v.strip.cells.slice(0, 7).every((c) => c.state === "off" && /before counting started/.test(c.title))).toBe(true);
    expect(v.strip.judged).toBe(0);
    expect(v.strip.streak).toBeNull();
    expect(v.strip.text).toBe("Counting started Nov 2");
    expect(v.figures[1]).toEqual({ value: "–", label: "Last week", tone: "none" });
    // Without a date, nothing changes.
    expect(targetView(byName("Network outreach"), facts, FRI).strip.judged).toBe(7);
  });
  it("from a later week: only the weeks since count, and 'met N of M' uses the weeks judged", () => {
    const later: Facts = { ...facts, from: "2026-10-19" };
    const v = targetView(byName("Network outreach"), later, FRI);
    expect(v.strip.judged).toBe(2);
    expect(v.strip.text).toMatch(/^Since Oct 19 · met \d of 2/);
  });
  it("Past weeks and Most missed leave out the weeks before it", () => {
    expect(pastWeeks(targets, from, FRI)).toEqual([]);
    expect(mostMissed(targets, from, FRI)).toBeNull();
    const later: Facts = { ...facts, from: "2026-10-19" };
    expect(pastWeeks(targets, later, FRI).map((w) => w.weekStart)).toEqual(["2026-10-26", "2026-10-19"]);
    expect(mostMissed(targets, later, FRI)?.of).toBe(2);
  });
  it("a day before it judges nothing, so no reason is asked", () => {
    const before = judgeDay(targets, { ...facts, from: "2026-11-05" }, WED);
    expect(before.every((j) => !j.judged)).toBe(true);
    expect(askedForReason(before)).toEqual([]);
    expect(judgeDay(targets, { ...facts, from: "2026-11-04" }, WED).some((j) => j.judged)).toBe(true);
  });
  it("Most missed over a month counts only the weeks since", () => {
    const m = mostMissedIn(targets, { ...facts, from: "2026-10-26" }, { start: "2026-10-01", end: FRI }, FRI, [], true);
    expect(m?.weeks?.of).toBe(1);
  });
});

describe("weekend work (Bram, 2026-11-09): counts toward the coming week; Weekend column; Weekend in Monday's tiles", () => {
  const MON = "2026-11-09";
  const SUN = "2026-11-08";
  const wk: Facts = {
    ...EMPTY_FACTS,
    screened: [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ on: SUN, outcome: "passed" as const, name: `Sun ${i}`, reason: null })), { on: MON, outcome: "passed", name: "Mon 1", reason: null }],
    moves: [{ on: "2026-11-07", name: "Dalton Services", from: "CIM review", to: "Seller call", keyFinding: null, lane: "Deals" }],
    comms: [{ on: SUN, method: "email", contactId: "p1", contactName: "Priya", broker: false }, { on: SUN, method: "email", contactId: "p2", contactName: "Tom", broker: false }],
    actionsDone: [{ on: SUN, name: "Dalton Services", label: "Send the NDA", area: "Deals" }],
  };
  it("the week of Mon Nov 9 counts Saturday and Sunday; Monday's own day does not", () => {
    expect(weekCount("listings_screened", wk, { start: MON, end: "2026-11-13" }).value).toBe(11);
    expect(weekCount("deals_moved", wk, { start: MON, end: "2026-11-13" }).value).toBe(1);
    expect(weekCount("listings_screened", wk, { start: "2026-11-02", end: "2026-11-06" }).value).toBe(0);
    expect(weekCount("listings_screened", { ...wk, from: MON }, { start: MON, end: "2026-11-13" }).value).toBe(1);
  });
  it("on Saturday and Sunday, This week is the coming week", () => {
    expect(thisWeekFor(SUN)).toEqual({ start: MON, end: "2026-11-13" });
    expect(thisWeekFor("2026-11-07")).toEqual({ start: MON, end: "2026-11-13" });
    expect(thisWeekFor("2026-11-06")).toEqual({ start: "2026-11-02", end: "2026-11-06" });
  });
  it("Targets on Monday: Today 1 of 5, Weekend 10, This week 11 of 5", () => {
    const v = targetView(byName("Listings screened"), wk, MON);
    expect([v.figures[0], v.weekend, v.figures[1]].map((f) => `${f.label} ${f.value}`)).toEqual(["Today 1 of 5", "Weekend 10", "This week 11 of 5"]);
    expect(weekendCount("deals_moved", wk, { start: MON, end: "2026-11-13" }, MON)).toBe(1);
  });
  it("Targets on Sunday: plain numbers, nothing asked, Weekend so far; the strip says when the week starts", () => {
    // As it stands on Sunday: nothing from Monday yet.
    const sun: Facts = { ...wk, screened: wk.screened.filter((x) => x.on <= SUN) };
    const v = targetView(byName("Listings screened"), sun, SUN);
    expect([v.figures[0], v.weekend, v.figures[1]].map((f) => `${f.label} ${f.value} ${f.tone}`)).toEqual(["Today 10 plain", "Weekend 10 plain", "This week 10 plain"]);
    expect(v.mark).toBe("now");
    expect(v.strip.text).toBe("Mon to Fri · starts Monday");
    const w = targetView(byName("Network outreach"), sun, SUN);
    expect([w.figures[0], w.weekend, w.figures[1]].map((f) => `${f.label} ${f.value}`)).toEqual(["This week 2 of 10", "Weekend 2", "Last week 0 of 10"]);
  });
  it("Monday's report: every tile gets the weekend's number; none when nothing was done; none on Tuesday", () => {
    const tiles = todayTiles(dayNumbers(wk, MON, [], 5), targets);
    const t = withWeekend(tiles, wk, MON);
    expect(t.map((x) => `${x.label} ${x.weekend}`)).toEqual(["Listings screened 10", "Deals moved 1", "Next actions done 1", "Calls 0", "Emails 2", "Network outreach 2"]);
    expect(withWeekend(tiles, EMPTY_FACTS, MON).some((x) => x.weekend !== undefined)).toBe(false);
    expect(withWeekend(tiles, wk, "2026-11-10").some((x) => x.weekend !== undefined)).toBe(false);
    expect(withWeekend(tiles, { ...wk, from: MON }, MON).some((x) => x.weekend !== undefined)).toBe(false);
    // A day off asks for nothing: the tiles of a Sunday report have no "of 5" and no color.
    expect(todayTiles(dayNumbers(wk, SUN, [], 5), targets, false)[0]).toMatchObject({ value: "10", status: "neutral", pct: null });
    expect(judgeDay(targets, wk, MON).find((j) => j.name === "Listings screened")?.value).toBe(1);
  });
  it("the email: 'Weekend 10' under a hairline in each tile, and in the text", () => {
    const d: ReportData = {
      partnerName: "Jake Morgan", partnerFirst: "Jake", dateLong: "Monday, Nov 9, 2026", dateShort: "Monday, Nov 9", withWeek: false,
      pill: { text: "1 of 6 targets met", status: "missed" }, today: withWeekend(todayTiles(dayNumbers(wk, MON, [], 5), targets), wk, MON),
      targets: [], owed: null, waits: [], threshold: 5, deals: [], jobs: [], period: "today", week: null, tomorrow: { label: "Tomorrow", text: null },
    };
    const html = reportInnerHtml(d);
    expect(html.match(/data-weekend="1"/g)?.length).toBe(6);
    expect(html).toContain("Weekend <b>10</b>");
    expect(reportText(d)).toContain("Listings screened: 1 of 5 (1 passed) · Weekend 10");
    expect(reportInnerHtml({ ...d, today: todayTiles(dayNumbers(wk, MON, [], 5), targets) })).not.toContain("data-weekend");
  });
});

describe("a day off asks nothing (Bram, 2026-11-09)", () => {
  it("a per-weekday target on a Sunday is a plain number, never Met; a yes/no Weekend is 1 at most", () => {
    const sun = judgeDay(targets, { ...EMPTY_FACTS, screened: [1, 2, 3, 4, 5, 6].map((i) => ({ on: "2026-11-08", outcome: "passed" as const, name: `S${i}`, reason: null })) }, "2026-11-08");
    expect(sun.find((j) => j.name === "Listings screened")).toMatchObject({ value: 6, met: false, judged: false, figure: "6" });
    const focus: Facts = { ...EMPTY_FACTS, focusDone: [{ on: "2026-11-07", text: "A" }, { on: "2026-11-08", text: "B" }] };
    expect(weekendCount("rosara_focus_done", focus, { start: "2026-11-09", end: "2026-11-13" }, "2026-11-09")).toBe(1);
  });
  it("Most missed waits for the week's first work day", () => {
    expect(mostMissedIn(targets, EMPTY_FACTS, { start: "2026-11-09", end: "2026-11-13" }, "2026-11-08")).toBeNull();
  });
});

