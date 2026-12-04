import { describe, expect, it } from "vitest";
import { parseAddresses, planSentEmails, sentQueries, shouldCheckSent, type SentMessage, type SentPerson } from "./gmail-sent";

const people: SentPerson[] = [
  { id: "mark", email: "Mark@ReedBrokers.com", organizationId: "org1" },
  { id: "sarah", email: "sarah@example.com", organizationId: null },
  { id: "sarah2", email: "sarah@example.com", organizationId: null },
];
const msg = (id: string, to: string[], at = "2026-12-04T15:00:00.000Z", subject = "Hello"): SentMessage => ({ id, threadId: `t-${id}`, at, to, subject });

describe("emails sent from Gmail (Bram, 2026-12-04)", () => {
  it("reads the addresses of a To header, lower case, each once", () => {
    expect(parseAddresses('Mark Reed <Mark@ReedBrokers.com>, "Kim, Rachel" <rachel@x.co>, mark@reedbrokers.com')).toEqual(["mark@reedbrokers.com", "rachel@x.co"]);
    expect(parseAddresses("")).toEqual([]);
    expect(parseAddresses(null)).toEqual([]);
  });

  it("asks Gmail only for Sent mail to the addresses on Contacts, a set number of addresses a search", () => {
    expect(sentQueries(["A@x.com", "b@y.com", "a@x.com"], 1764547200.9)).toEqual(["in:sent after:1764547200 {to:a@x.com to:b@y.com}"]);
    const many = Array.from({ length: 45 }, (_, n) => `p${n}@x.com`);
    const qs = sentQueries(many, 10);
    expect(qs).toHaveLength(3);
    expect(qs[2]).toBe("in:sent after:10 {to:p40@x.com to:p41@x.com to:p42@x.com to:p43@x.com to:p44@x.com}");
    // An address that is not a plain address never reaches the search.
    expect(sentQueries(["bad address", "x@y.com} OR in:inbox {", "ok@z.org"], 0)).toEqual(["in:sent after:0 {to:ok@z.org}"]);
    expect(sentQueries([], 0)).toEqual([]);
  });

  it("saves one row per person on Contacts in To; anyone else in To is left out", () => {
    const rows = planSentEmails({ messages: [msg("m1", ["mark@reedbrokers.com", "stranger@z.com", "sarah@example.com"], "2026-12-04T15:00:00.000Z", "CIM questions")], people, known: new Set(), saved: new Set() });
    expect(rows).toEqual([
      { messageId: "m1", threadId: "t-m1", at: "2026-12-04T15:00:00.000Z", subject: "CIM questions", contactId: "mark", organizationId: "org1" },
      { messageId: "m1", threadId: "t-m1", at: "2026-12-04T15:00:00.000Z", subject: "CIM questions", contactId: "sarah", organizationId: null },
    ]);
  });

  it("never saves an email twice: one written in the app or a report (known), or one already brought in (saved)", () => {
    const messages = [msg("app1", ["mark@reedbrokers.com"]), msg("m2", ["mark@reedbrokers.com", "sarah@example.com"]), msg("m2", ["mark@reedbrokers.com"])];
    const rows = planSentEmails({ messages, people, known: new Set(["app1"]), saved: new Set(["m2:mark"]) });
    expect(rows.map((r) => `${r.messageId}:${r.contactId}`)).toEqual(["m2:sarah"]);
  });

  it("leaves out the owner's own address, mail before the start, and a message with no usable time", () => {
    const mine: SentPerson[] = [...people, { id: "me", email: "bram@cyanarc.com", organizationId: null }];
    const rows = planSentEmails({
      messages: [msg("m1", ["bram@cyanarc.com", "sarah@example.com"]), msg("old", ["sarah@example.com"], "2026-11-20T10:00:00.000Z"), msg("odd", ["sarah@example.com"], "not a date"), msg("m3", ["sarah@example.com"], "2026-12-03T10:00:00.000Z", "")],
      people: mine,
      known: new Set(),
      saved: new Set(),
      ownerEmail: "Bram@CyanArc.com",
      since: "2026-11-28T05:00:00.000Z",
    });
    expect(rows.map((r) => [r.messageId, r.contactId, r.subject])).toEqual([["m1", "sarah", "Hello"], ["m3", "sarah", "(No subject)"]]);
  });

  it("reads Gmail again only when the last read is a few minutes old", () => {
    const now = new Date("2026-12-04T15:00:00Z");
    expect(shouldCheckSent(null, now)).toBe(true);
    expect(shouldCheckSent("2026-12-04T14:58:00Z", now)).toBe(false);
    expect(shouldCheckSent("2026-12-04T14:54:00Z", now)).toBe(true);
  });
});
