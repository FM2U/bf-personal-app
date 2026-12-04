/**
 * Emails sent from Gmail (Bram, approved 2026-11-18 and 2026-12-04; report counts release 2,
 * claude/2026-12-04-report-counts-release-2-build-plan.md). Until now only an email written in the app's Email window
 * was on record, so an email Bram sent straight from Gmail counted nowhere. The app now reads Gmail's Sent mail for
 * the messages addressed (To) to someone on Contacts and saves each once per person: the time, the subject and the
 * Gmail ids, never the body. Gmail is asked for those addresses only (sentQueries), so no other mail is listed or
 * opened. A message already on record (written in the app, or a report sent to a partner) is skipped.
 * Pure, tested in gmail-sent.test.ts; the database and Google side is gmail-sent-sync.ts.
 */

export type SentMessage = { id: string; threadId: string; /** When it was sent, ISO. */ at: string; /** The To addresses, lower case. */ to: string[]; subject: string };
export type SentPerson = { id: string; email: string; organizationId: string | null };
export type SentRow = { messageId: string; threadId: string; at: string; subject: string; contactId: string; organizationId: string | null };

/** How many addresses one Gmail search asks about (keeps each search short). */
export const SENT_ADDRESSES_PER_QUERY = 20;

const ADDRESS = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** The addresses in a To header ("Mark Reed <mark@x.com>, rita@y.com"), lower case, each once. */
export function parseAddresses(header: string | null | undefined): string[] {
  return [...new Set((String(header ?? "").match(ADDRESS) ?? []).map((a) => a.toLowerCase()))];
}

/** An address safe to put in a Gmail search (anything else is left out of the search). */
function searchable(email: string): boolean {
  return /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) && !email.includes("'");
}

/**
 * The Gmail searches for Sent mail to these addresses since an instant (epoch seconds): "in:sent after:1764547200
 * {to:a@x.com to:b@y.com}" (braces mean any of them), at most SENT_ADDRESSES_PER_QUERY addresses a search.
 */
export function sentQueries(addresses: readonly string[], afterEpoch: number, perQuery = SENT_ADDRESSES_PER_QUERY): string[] {
  const list = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(searchable))];
  const out: string[] = [];
  for (let n = 0; n < list.length; n += perQuery) out.push(`in:sent after:${Math.max(0, Math.floor(afterEpoch))} {${list.slice(n, n + perQuery).map((a) => `to:${a}`).join(" ")}}`);
  return out;
}

/**
 * The rows to save. `known` are the Gmail message ids already on record from the app itself (an email written in the
 * app, a report sent to a partner): those messages are skipped whole. `saved` are the pairs "<message id>:<contact
 * id>" already brought in from Gmail. The owner's own address is never a person reached. One row per person and
 * message; a person listed twice on Contacts (two records with one address) gets the first record.
 */
export function planSentEmails(i: { messages: readonly SentMessage[]; people: readonly SentPerson[]; known: ReadonlySet<string>; saved: ReadonlySet<string>; ownerEmail?: string | null; /** Leave out anything sent before this instant (ISO). */ since?: string | null }): SentRow[] {
  const byEmail = new Map<string, SentPerson>();
  for (const p of i.people) {
    const e = String(p.email ?? "").trim().toLowerCase();
    if (e && !byEmail.has(e)) byEmail.set(e, p);
  }
  const me = String(i.ownerEmail ?? "").trim().toLowerCase();
  const out: SentRow[] = [];
  const seen = new Set<string>();
  for (const m of i.messages) {
    if (!m.id || i.known.has(m.id)) continue;
    if (!Number.isFinite(Date.parse(m.at)) || (i.since && m.at < i.since)) continue;
    for (const a of m.to) {
      if (a === me) continue;
      const p = byEmail.get(a);
      if (!p) continue;
      const pair = `${m.id}:${p.id}`;
      if (i.saved.has(pair) || seen.has(pair)) continue;
      seen.add(pair);
      out.push({ messageId: m.id, threadId: m.threadId, at: m.at, subject: (m.subject || "(No subject)").slice(0, 300), contactId: p.id, organizationId: p.organizationId });
    }
  }
  return out;
}

/** Gmail is read again when the last read is this old (the same pause as the reply check). */
export const SENT_CHECK_MINUTES = 5;

export function shouldCheckSent(lastChecked: string | null | undefined, now: Date, minutes = SENT_CHECK_MINUTES): boolean {
  if (!lastChecked) return true;
  const t = Date.parse(lastChecked);
  return !Number.isFinite(t) || now.getTime() - t >= minutes * 60_000;
}
