import { mentions } from "@/lib/accountability/activity";

/**
 * Which deal a meeting or an email with a person belongs to (Bram, 2026-12-04; report counts release 2,
 * claude/2026-12-04-report-counts-release-2-build-plan.md). Until now a calendar meeting reached a deal only when the
 * event's title contained the deal's name, so a meeting with the deal's broker showed on the broker and not on the
 * deal. The rule, in this order:
 *   1. the title or subject names an open deal: that deal;
 *   2. the email is in a Gmail conversation already on a deal: that deal;
 *   3. the person is the Broker or the Associate on exactly one open deal: that deal;
 *   4. the person is the Broker or the Associate on several open deals: no deal yet, and the row asks "Which deal?";
 *   5. otherwise: no deal (the person only).
 * Pure, tested in deal-of-contact.test.ts.
 */

export type OpenDeal = { id: string; name: string; companyName?: string | null; brokerId?: string | null; associateId?: string | null };

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** The open deals a person is the Broker or the Associate on, in the order given. */
export function dealsOfPerson(deals: readonly OpenDeal[], contactId: string | null | undefined): OpenDeal[] {
  if (!contactId) return [];
  return deals.filter((d) => same(d.brokerId, contactId) || same(d.associateId, contactId));
}

/** The first open deal whose name (or company name) the text contains as whole words. */
export function dealNamedIn(deals: readonly OpenDeal[], text: string | null | undefined): OpenDeal | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  return deals.find((d) => [d.companyName, d.name].some((n) => typeof n === "string" && !!n.trim() && mentions(t, n))) ?? null;
}

/**
 * The deal for one meeting or email. `ask` lists the deals to choose among when the app cannot tell (rule 4); it is
 * empty whenever a deal was found or the person is on no deal.
 */
export function dealFor(i: { text?: string | null; contactId?: string | null; threadDealId?: string | null; deals: readonly OpenDeal[] }): { dealId: string | null; ask: OpenDeal[] } {
  const named = dealNamedIn(i.deals, i.text);
  if (named) return { dealId: named.id, ask: [] };
  if (i.threadDealId) return { dealId: i.threadDealId, ask: [] };
  const own = dealsOfPerson(i.deals, i.contactId);
  if (own.length === 1) return { dealId: own[0].id, ask: [] };
  return { dealId: null, ask: own.length > 1 ? own : [] };
}
