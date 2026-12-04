import { describe, expect, it } from "vitest";
import { dealFor, dealNamedIn, dealsOfPerson, type OpenDeal } from "./deal-of-contact";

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
