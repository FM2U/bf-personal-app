import { describe, expect, it } from "vitest";
import { dealFor, dealNamedIn, dealsOfPerson, isLinkable, linkChoices, linkDefault, type LinkRecord, type OpenDeal } from "./deal-of-contact";

const deals: OpenDeal[] = [
  { id: "d1", name: "Dalton Services", companyName: null, brokerId: "mark", associateId: null },
  { id: "d2", name: "Harbor HVAC", companyName: "Harbor Heating & Air", brokerId: "rita", associateId: "amy" },
  { id: "d3", name: "Lakeview Dental Lab", companyName: null, brokerId: "RITA", associateId: null },
  { id: "d4", name: "Summit Signs", companyName: null, brokerId: null, associateId: null },
];

describe("which deal a meeting or an email with a person belongs to (Bram, 2026-12-04)", () => {
  it("lists the open deals a person is the Broker or the Associate on", () => {
    expect(dealsOfPerson(deals, "mark").map((d) => d.id)).toEqual(["d1"]);
    expect(dealsOfPerson(deals, "rita").map((d) => d.id)).toEqual(["d2", "d3"]);
    expect(dealsOfPerson(deals, "amy").map((d) => d.id)).toEqual(["d2"]);
    expect(dealsOfPerson(deals, "nobody")).toEqual([]);
    expect(dealsOfPerson(deals, null)).toEqual([]);
  });

  it("a title or subject that names a deal wins, by the deal's name or its company name, whole words only", () => {
    expect(dealNamedIn(deals, "Call re Summit Signs price")?.id).toBe("d4");
    expect(dealNamedIn(deals, "Harbor Heating & Air: follow-up")?.id).toBe("d2");
    expect(dealNamedIn(deals, "Summit Signsmith lunch")).toBeNull();
    expect(dealFor({ text: "Summit Signs: CIM questions", contactId: "mark", deals })).toEqual({ dealId: "d4", ask: [] });
  });

  it("then the conversation's deal, then the person's one deal", () => {
    expect(dealFor({ text: "Re: quick question", contactId: "rita", threadDealId: "d3", deals })).toEqual({ dealId: "d3", ask: [] });
    expect(dealFor({ text: "Catch-up", contactId: "mark", deals })).toEqual({ dealId: "d1", ask: [] });
    expect(dealFor({ text: "Catch-up", contactId: "amy", deals })).toEqual({ dealId: "d2", ask: [] });
  });

  it("a person on several open deals: no deal yet, and the deals to choose among", () => {
    const r = dealFor({ text: "Rita Caldwell catch-up", contactId: "rita", deals });
    expect(r.dealId).toBeNull();
    expect(r.ask.map((d) => d.name)).toEqual(["Harbor HVAC", "Lakeview Dental Lab"]);
  });

  it("a person on no deal: the person only, nothing to ask", () => {
    expect(dealFor({ text: "Coffee", contactId: "nobody", deals })).toEqual({ dealId: null, ask: [] });
    expect(dealFor({ text: "Coffee", contactId: null, deals })).toEqual({ dealId: null, ask: [] });
  });
});

describe("the records a call, meeting or email can be linked to (release 2b, Bram 2026-12-04)", () => {
  const records: LinkRecord[] = [
    { id: "d1", name: "Dalton Services", track: "Acquisition", brokerId: "mark" },
    { id: "d2", name: "Harbor HVAC", track: "Acquisition", brokerId: "rita", associateId: "amy" },
    { id: "d3", name: "Lakeview Dental Lab", track: "Acquisition", brokerId: "rita" },
    { id: "j1", name: "COO, Peachtree Logistics", track: "Job search", brokerId: "recruiter" },
    { id: "c1", name: "Sunrise Home Care", track: "Consulting" },
  ];

  it("offers the person's own deals first, then every other open record under its track", () => {
    const r = linkChoices(records, "rita");
    expect(r.own.map((x) => x.id)).toEqual(["d2", "d3"]);
    expect(r.groups.map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([["Deals", ["d1"]], ["Job search", ["j1"]], ["Consulting", ["c1"]]]);
  });

  it("a person on no deal, or no person yet: every open record, nothing first", () => {
    for (const who of ["nobody", null]) {
      const r = linkChoices(records, who);
      expect(r.own).toEqual([]);
      expect(r.groups.map((g) => g.items.length)).toEqual([3, 1, 1]);
    }
    // A track with nothing left to offer is not shown.
    expect(linkChoices(records.filter((x) => x.track !== "Consulting"), "recruiter").groups.map((g) => g.label)).toEqual(["Deals"]);
  });

  it("the Deal field starts on the person's one open deal, else on none", () => {
    expect(linkDefault(records, "mark")).toBe("d1");
    expect(linkDefault(records, "amy")).toBe("d2");
    expect(linkDefault(records, "recruiter")).toBe("j1");
    expect(linkDefault(records, "rita")).toBeNull();
    expect(linkDefault(records, "nobody")).toBeNull();
    expect(linkDefault(records, null)).toBeNull();
  });
});

describe("which records can be linked (release 2b)", () => {
  it("open, in a stage, and not a listing still waiting in Screen listings", () => {
    expect(isLinkable({ status: "open", stage_id: "s1", screened: true })).toBe(true);
    expect(isLinkable({ status: "open", stage_id: "s1", screened: null })).toBe(true);
    expect(isLinkable({ status: "open", stage_id: "s1", screened: false })).toBe(false);
    expect(isLinkable({ status: "open", stage_id: null, screened: true })).toBe(false);
    expect(isLinkable({ status: "passed", stage_id: "s1", screened: true })).toBe(false);
  });
});
