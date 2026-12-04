import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysISO } from "@/lib/calc/dates";
import { isGoogleConfigured } from "@/lib/env";
import { getGoogleConnection, getSentMessages, googleAuth, listSentIds } from "@/lib/google";
import { replyPermission, type SendPermission } from "@/lib/google-scopes";
import { parseAddresses, planSentEmails, sentQueries, shouldCheckSent, type SentPerson } from "@/lib/gmail-sent";
import { isMissingSchemaError } from "@/lib/schema-guard";
import { localInstant } from "@/lib/accountability/calendar-meetings";
import { thisWeekOf, weekCountFrom } from "@/lib/work-week";
import { dealFor, isLinkable, type OpenDeal } from "@/lib/work/deal-of-contact";
import type { Row } from "@/lib/types";

/**
 * Emails sent from Gmail, the database and Google side (push L, Bram 2026-12-04; the rules are in gmail-sent.ts and
 * claude/2026-12-04-report-counts-release-2-build-plan.md). Reads Gmail's Sent mail for messages To someone on
 * Contacts since the start of the week's count (the Saturday before a Monday work week), and saves each once per
 * person as an outgoing email on the person's record, on the right deal when the app can tell (deal-of-contact.ts).
 * Runs when End of day reads the calendar, when Home looks for replies, and in the report jobs, at most once every
 * few minutes. Before the database update (UPDATE_PREVIEW_PUSH_L.sql) nothing is read and nothing is saved.
 * Never throws.
 */

export type SentSync = { state: "ok" | "skipped" | "error" | "not_ready" | Exclude<SendPermission, "allowed">; added: number; error?: string };

/** Privacy (2026-11-16, the calendar's rule): close friends and friends stay out unless they are part of the work (a role or a purpose). */
function isWorkPerson(p: Row): boolean {
  return !["close", "friend"].includes(String(p.relationship_group ?? "")) || !!p.outreach_role || (Array.isArray(p.purposes) && p.purposes.length > 0);
}

export async function syncSentEmails(sb: SupabaseClient, c: { ownerId: string; tz: string; today: string }, opts: { force?: boolean; now?: Date } = {}): Promise<SentSync> {
  const now = opts.now ?? new Date();
  try {
    if (!isGoogleConfigured()) return { state: "not_connected", added: 0 };
    const conn = await getGoogleConnection(sb, c.ownerId);
    const perm = replyPermission(conn);
    if (perm !== "allowed") return { state: perm, added: 0 };
    if (!opts.force && !shouldCheckSent((conn?.sent_checked_at as string | null) ?? null, now)) return { state: "skipped", added: 0 };
    // Marked first, so two pages opening at once do not both read. Before the database update this fails: nothing is read.
    const mark = await sb.from("google_connections").update({ sent_checked_at: now.toISOString() }).eq("owner_id", c.ownerId);
    if (mark.error) return isMissingSchemaError(mark.error) ? { state: "not_ready", added: 0 } : { state: "error", added: 0, error: mark.error.message };

    const { data: contactRows } = await sb.from("contacts").select("id,email,organization_id,relationship_group,outreach_role,purposes").eq("owner_id", c.ownerId).is("archived_at", null).not("email", "is", null).limit(5000);
    const people: SentPerson[] = ((contactRows ?? []) as Row[]).filter((p) => String(p.email ?? "").trim() && isWorkPerson(p)).map((p) => ({ id: String(p.id), email: String(p.email), organizationId: p.organization_id ? String(p.organization_id) : null }));
    if (!people.length) return { state: "ok", added: 0 };

    // From the start of the week's count, and never less than three days back (so a Friday evening email is still
    // found on Saturday, when a new week's count has begun).
    const weekStart = weekCountFrom(thisWeekOf(c.today).start);
    const fromDay = [weekStart, addDaysISO(c.today, -3)].sort()[0];
    const since = localInstant(fromDay, "00:00", c.tz);
    const auth = await googleAuth(sb, c.ownerId);
    if (!auth) return { state: "not_connected", added: 0 };

    let ids: string[];
    try {
      ids = await listSentIds(auth, sentQueries(people.map((p) => p.email), Date.parse(since) / 1000));
    } catch (e) {
      return fromGoogle(e);
    }
    if (!ids.length) return { state: "ok", added: 0 };

    // What is already on record: written in the app or a report (skipped whole), or brought in before (per person).
    const [{ data: commRows, error: commErr }, { data: reportRows }] = await Promise.all([
      sb.from("communications").select("gmail_message_id,contact_id,sent_from_gmail").eq("owner_id", c.ownerId).in("gmail_message_id", ids).limit(5000),
      sb.from("partner_reports").select("gmail_message_id").eq("owner_id", c.ownerId).in("gmail_message_id", ids).limit(5000),
    ]);
    if (commErr) return isMissingSchemaError(commErr) ? { state: "not_ready", added: 0 } : { state: "error", added: 0, error: commErr.message };
    const known = new Set<string>(((reportRows ?? []) as Row[]).map((r) => String(r.gmail_message_id)));
    const saved = new Set<string>();
    const brought = new Set<string>();
    for (const r of (commRows ?? []) as Row[]) {
      if (r.sent_from_gmail) {
        saved.add(`${String(r.gmail_message_id)}:${String(r.contact_id)}`);
        brought.add(String(r.gmail_message_id));
      } else known.add(String(r.gmail_message_id));
    }
    const fresh = ids.filter((id) => !known.has(id) && !brought.has(id));
    if (!fresh.length) return { state: "ok", added: 0 };

    let messages;
    try {
      messages = await getSentMessages(auth, fresh);
    } catch (e) {
      return fromGoogle(e);
    }
    const rows = planSentEmails({ messages: messages.map((m) => ({ id: m.id, threadId: m.threadId, at: m.at, to: parseAddresses(m.to), subject: m.subject })), people, known, saved, ownerEmail: (conn?.google_email as string | null) ?? null, since });
    if (!rows.length) return { state: "ok", added: 0 };

    // The deal: named in the subject, the conversation's deal, or the person's one open deal (deal-of-contact.ts).
    const threads = [...new Set(rows.map((r) => r.threadId))];
    const [{ data: items }, { data: threadRows }] = await Promise.all([
      sb.from("pipeline_items").select("id,name,company_name,status,stage_id,screened,primary_contact_id,broker_associate_contact_id").eq("owner_id", c.ownerId).eq("status", "open").limit(5000),
      sb.from("communications").select("gmail_thread_id,pipeline_item_id").eq("owner_id", c.ownerId).in("gmail_thread_id", threads).not("pipeline_item_id", "is", null).limit(2000),
    ]);
    const deals: OpenDeal[] = ((items ?? []) as Row[]).filter(isLinkable).map((r) => ({ id: String(r.id), name: String(r.name ?? ""), companyName: (r.company_name as string | null) ?? null, brokerId: r.primary_contact_id ? String(r.primary_contact_id) : null, associateId: r.broker_associate_contact_id ? String(r.broker_associate_contact_id) : null }));
    const open = new Set(deals.map((d) => d.id));
    const threadDeal = new Map<string, string>();
    for (const t of (threadRows ?? []) as Row[]) if (!threadDeal.has(String(t.gmail_thread_id))) threadDeal.set(String(t.gmail_thread_id), String(t.pipeline_item_id));

    let added = 0;
    let lastError: string | undefined;
    for (const r of rows) {
      const viaThread = threadDeal.get(r.threadId) ?? null;
      const deal = dealFor({ text: r.subject, contactId: r.contactId, threadDealId: viaThread && open.has(viaThread) ? viaThread : null, deals });
      const { error } = await sb.from("communications").insert({
        owner_id: c.ownerId,
        occurred_at: r.at,
        method: "email",
        direction: "outgoing",
        contact_id: r.contactId,
        organization_id: r.organizationId,
        subject: r.subject,
        is_outreach: true,
        purpose: "general",
        pipeline_item_id: deal.dealId,
        gmail_message_id: r.messageId,
        gmail_thread_id: r.threadId,
        sent_from_gmail: true,
      });
      // 23505: already saved (another read saved it a moment ago).
      if (error && error.code !== "23505") {
        if (isMissingSchemaError(error)) return { state: "not_ready", added };
        lastError = error.message;
        continue;
      }
      if (!error) added++;
    }
    return { state: "ok", added, ...(lastError ? { error: lastError } : {}) };
  } catch (e) {
    return { state: "error", added: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Google said no (the permission is missing or was taken back): reconnect; anything else is an error for this read. */
function fromGoogle(e: unknown): SentSync {
  const status = Number((e as { response?: { status?: unknown } })?.response?.status ?? (e as { code?: unknown })?.code ?? NaN);
  const text = e instanceof Error ? e.message : String(e);
  if (status === 401 || status === 403 || /insufficient|invalid_grant/i.test(text)) return { state: "reconnect", added: 0, error: text };
  return { state: "error", added: 0, error: text };
}

/** For a page: the same read, but it never holds the page longer than a few seconds. */
export async function syncSentEmailsQuietly(sb: SupabaseClient, c: { ownerId: string; tz: string; today: string }, ms = 8000): Promise<SentSync> {
  const timeout = new Promise<SentSync>((resolve) => setTimeout(() => resolve({ state: "skipped", added: 0, error: "timed out" }), ms));
  return Promise.race([syncSentEmails(sb, c), timeout]);
}
