// LOCAL TESTING ONLY: report counts release 2 (push L, Bram 2026-12-04;
// claude/2026-12-04-report-counts-release-2-build-plan.md). An email sent straight from Gmail to someone on Contacts
// is brought in once per person and counts; a meeting or an email with a person lands on the deal that person is the
// Broker or the Associate on (one deal: by itself; several: the row asks "Which deal?"); without the Gmail permission
// End of day says so; before the database update nothing is read and no page breaks.
// Needs a fresh local database and the built app with the stand-ins (dev-tools/start-local.sh), on the real clock.
// The last step takes the push L columns away again, so run nothing else on this database afterwards.
// Usage: NODE_PATH=$(npm root -g) node dev-tools/check-gmail-sent.cjs [baseUrl]   (SHOTS_DIR=<folder> saves screenshots)
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { cookie } = require("./session.cjs");
const pg = require(path.join(__dirname, "..", "node_modules", "pg"));

const BASE = process.argv[2] || "http://localhost:3000";
const SHOTS = process.env.SHOTS_DIR || "";
const GOOGLE = process.env.GOOGLE_API_MOCK_URL || "http://localhost:54329";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:5432/bf_dev" });
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const all = async (sql, args = []) => (await db.query(sql, args)).rows;

let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e && e.message ? e.message : e).split("\n").slice(0, 4).join("\n     ")}`);
  }
}
const assert = (c, msg) => {
  if (!c) throw new Error(msg);
};
const until = async (fn, msg, tries = 80) => {
  for (let i = 0; i < tries; i++) {
    if (await fn().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(msg);
};
const post = async (p, body) => (await fetch(`${GOOGLE}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

(async () => {
  await db.connect();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ env: { ...process.env, LD_PRELOAD: "", FAKETIME: "" } });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([cookie]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  const open = async (p) => {
    await page.goto(`${BASE}${p}`);
    await page.waitForLoadState("networkidle");
  };
  /** End of day with the calendar and Gmail part finished. `again` lets Gmail's Sent mail be read again at once. */
  const eod = async (again = true) => {
    if (again) await db.query("update google_connections set sent_checked_at = null").catch(() => {});
    await open("/work/end-of-day");
    await page.getByTestId("activity-calendar-note").waitFor({ timeout: 20000 });
    await until(async () => !(await page.getByTestId("activity-calendar-note").innerText()).includes("Reading your calendar"), "the calendar part never finished");
    await page.waitForLoadState("networkidle");
  };
  const rowOf = (text) => page.getByTestId("activity-row").filter({ hasText: text }).first();
  const fromGmail = async () => all("select c.subject, c.pipeline_item_id, p.name as person from communications c join contacts p on p.id = c.contact_id where c.sent_from_gmail order by c.occurred_at");

  // No sample calendar events, so no step depends on the time of day.
  await post("/__mode", { calendarEvents: false }).catch(() => {});

  await step("Sample data is loaded and Google is connected", async () => {
    await open("/settings/data");
    if (!(await page.getByText("Sample data loaded").count()) && (await page.getByTestId("sample-load").count())) {
      const confirm = page.getByTestId("sample-confirm-real");
      if (await confirm.count()) await confirm.check();
      await page.getByTestId("sample-load").click();
      await page.getByText("Sample data loaded").first().waitFor({ timeout: 90000 });
    }
    await open("/api/google/connect");
    assert((await one("select scopes from google_connections limit 1")).scopes.includes("gmail.readonly"), "the stand-in connection has no gmail.readonly");
  });

  // The people and deals of the check: Mark is the Broker on one open deal; Rita is the Broker on one and the Associate
  // on another; Sam is on Contacts and on no deal; Fay is a friend with no role (private, left out).
  let mark, rita, sam, fay, d1, d2, d3, d4;
  await step("Setup: one broker on one open deal, one broker on two, a contact on none, a private friend", async () => {
    const brokers = await all("select id, name, email from contacts where outreach_role = 'broker' and email is not null and archived_at is null order by name limit 2");
    const others = await all("select id, name, email from contacts where outreach_role = 'personal_network' and email is not null and archived_at is null order by name limit 2");
    assert(brokers.length === 2 && others.length === 2, "the sample data lacks two brokers and two network contacts with an email");
    [mark, rita] = brokers;
    [sam, fay] = others;
    await db.query("update contacts set relationship_group = 'friend', outreach_role = null, second_role = null, purposes = '{}' where id = $1", [fay.id]);
    const deals = await all("select i.id, i.name from pipeline_items i join pipelines p on p.id = i.pipeline_id where i.status = 'open' and p.kind = 'acquisition' and i.stage_id is not null and i.screened is distinct from false order by i.name limit 4");
    assert(deals.length === 4, "the sample data lacks four open deals");
    [d1, d2, d3, d4] = deals;
    await db.query("update pipeline_items set primary_contact_id = null where primary_contact_id = any($1)", [[mark.id, rita.id, sam.id, fay.id]]);
    await db.query("update pipeline_items set broker_associate_contact_id = null where broker_associate_contact_id = any($1)", [[mark.id, rita.id, sam.id, fay.id]]);
    await db.query("update pipeline_items set primary_contact_id = $1 where id = $2", [mark.id, d1.id]);
    await db.query("update pipeline_items set primary_contact_id = $1 where id = $2", [rita.id, d2.id]);
    await db.query("update pipeline_items set broker_associate_contact_id = $1 where id = $2", [rita.id, d3.id]);
  });

  await step("Emails sent from Gmail are brought in once per person on Contacts in To, on the right deal; a stranger, a private friend, a draft, and an email already on record are left out; Gmail is asked for Sent mail to those addresses only", async () => {
    await post("/__sentmail", { to: `${mark.name} <${mark.email}>`, subject: "Questions on the numbers", minutesAgo: 50 });
    await post("/__sentmail", { to: rita.email, subject: "Quick catch-up", minutesAgo: 40 });
    await post("/__sentmail", { to: `${sam.email}, stranger@nowhere.example`, subject: "Introduction", minutesAgo: 30 });
    await post("/__sentmail", { to: fay.email, subject: "Dinner on Saturday", minutesAgo: 25 });
    await post("/__sentmail", { to: sam.email, subject: `${d4.name}: who knows the owner?`, minutesAgo: 20 });
    await post("/__sentmail", { to: mark.email, subject: "A draft never sent", minutesAgo: 15, draft: true });
    const known = await post("/__sentmail", { to: mark.email, subject: "Written in the app", minutesAgo: 10 });
    const owner = (await one("select owner_id from contacts where id = $1", [mark.id])).owner_id;
    await db.query("insert into communications (owner_id, occurred_at, method, direction, contact_id, subject, is_outreach, purpose, gmail_message_id, gmail_thread_id) values ($1, now() - interval '10 minutes', 'email', 'outgoing', $2, 'Written in the app', true, 'general', $3, $4)", [owner, mark.id, known.id, known.threadId]);
    await eod();
    await until(async () => (await fromGmail()).length >= 4, "the emails sent from Gmail were not saved");
    const rows = await fromGmail();
    const got = rows.map((r) => `${r.person}|${r.subject}|${r.pipeline_item_id ?? "none"}`).sort();
    const want = [`${mark.name}|Questions on the numbers|${d1.id}`, `${rita.name}|Quick catch-up|none`, `${sam.name}|Introduction|none`, `${sam.name}|${d4.name}: who knows the owner?|${d4.id}`].sort();
    assert(JSON.stringify(got) === JSON.stringify(want), `saved: ${JSON.stringify(got)}; wanted ${JSON.stringify(want)}`);
    const searches = (await (await fetch(`${GOOGLE}/__sentmail`)).json()).searches;
    assert(searches.length >= 1 && searches.every((q) => /^in:sent after:\d+ \{(to:\S+ ?)+\}$/.test(q)), `Gmail was asked: ${JSON.stringify(searches.slice(0, 2))}`);
    assert(!searches.some((q) => q.includes(fay.email.toLowerCase())), "Gmail was asked about the private friend's address");
  });

  await step("End of day: each email is an Email row with the person and the subject; a second read saves nothing twice", async () => {
    await eod();
    for (const t of [`Email to ${mark.name}: Questions on the numbers`, `Email to ${rita.name}: Quick catch-up`, `Email to ${sam.name}: Introduction`]) assert((await rowOf(t).count()) === 1, `no row "${t}"`);
    assert((await page.getByTestId("activity-row").filter({ hasText: "Dinner on Saturday" }).count()) === 0, "the private friend's email shows");
    assert((await fromGmail()).length === 4, "a second read saved an email again");
    assert((await all("select 1 from communications where subject = 'Written in the app'")).length === 1, "the email written in the app was saved a second time");
  });

  await step("The counts: the two brokers under Brokers contacted, the other person under Network outreach (a broker is not outreach)", async () => {
    const card = page.getByTestId("counts-check");
    if (await page.getByTestId("counts-open").count()) await page.getByTestId("counts-open").click();
    const lines = async (label) => (await card.locator(`[data-testid=count-tile][data-label="${label}"] [data-testid=count-lines]`).innerText()).replace(/\s+/g, " ");
    const brokers = await lines("Brokers contacted");
    const outreach = await lines("Network outreach");
    assert(brokers.includes(`${mark.name}: email`) && brokers.includes(`${rita.name}: email`), `Brokers contacted: ${brokers}`);
    assert(outreach.includes(`${sam.name}: email`) && !outreach.includes(mark.name) && !outreach.includes(rita.name), `Network outreach: ${outreach}`);
  });

  await step("Which deal? An email to a person on two open deals asks, with a button per deal and No deal; a pick puts the email on that deal (the deal is worked on today); Change deal and No deal take it off again and the row does not ask again", async () => {
    const row = rowOf(`Email to ${rita.name}: Quick catch-up`);
    const ask = row.getByTestId("activity-deal-ask");
    await ask.waitFor();
    const names = await ask.getByTestId("activity-deal-pick").allInnerTexts();
    assert(names.length === 2 && names.some((n) => n.includes(d2.name)) && names.some((n) => n.includes(d3.name)), `the deals offered: ${names.join(" | ")}`);
    assert((await rowOf(`Email to ${mark.name}: Questions on the numbers`).getByTestId("activity-deal-ask").count()) === 0, "the email to the broker on one deal asks too");
    // Release 2b: "Another deal" opens the list of every other open deal, job and lead (the person's own are the buttons).
    assert((await ask.getByTestId("activity-deal-other").count()) === 0, "the list of every deal shows before Another deal is clicked");
    await ask.getByTestId("activity-deal-more").click();
    const other = ask.getByTestId("activity-deal-other");
    await other.waitFor();
    const offered = await other.locator("option").evaluateAll((els) => els.map((e) => e.value));
    assert(offered.includes(d1.id) && !offered.includes(d2.id) && !offered.includes(d3.id), "Another deal does not list the other open deals only");
    if (SHOTS) await page.getByTestId("eod-activity").screenshot({ path: path.join(SHOTS, "which-deal.png") });
    await ask.locator(`[data-testid=activity-deal-pick][data-deal="${d3.id}"]`).click();
    await until(async () => (await one("select pipeline_item_id from communications where sent_from_gmail and subject = 'Quick catch-up'")).pipeline_item_id === d3.id, "the pick was not saved on the email");
    await eod(false);
    const again = rowOf(`Email to ${rita.name}: Quick catch-up`);
    assert((await again.getByTestId("activity-deal-ask").count()) === 0, "the row still asks after a pick");
    // The deal no longer shows under "Nothing recorded today on these".
    if (await page.getByTestId("counts-open").count()) await page.getByTestId("counts-open").click();
    if (await page.getByTestId("quiet-all").count()) await page.getByTestId("quiet-all").click();
    assert((await page.locator(`[data-testid=quiet-row][data-id="${d3.id}"]`).count()) === 0, "the deal still shows as not worked on today");
    await again.getByTestId("activity-deal-change").click();
    await again.getByTestId("activity-deal-none").click();
    await until(async () => (await one("select pipeline_item_id from communications where sent_from_gmail and subject = 'Quick catch-up'")).pipeline_item_id === null, "No deal was not saved");
    await eod(false);
    const last = rowOf(`Email to ${rita.name}: Quick catch-up`);
    assert((await last.getByTestId("activity-deal-ask").count()) === 0, "the row asks again after No deal");
    assert((await last.getByTestId("activity-deal-change").innerText()).trim() === "Link to deal", "the row has no way to link it to a deal later");
  });

  await step("A calendar meeting that has ended with the broker of one deal is saved on that deal though its title does not name the deal; with the person on two deals the Meeting row asks Which deal?", async () => {
    const now = Date.now();
    const addEvent = async (summary, startMs, endMs) => post("/calendar/v3/calendars/primary/events", { summary, start: { dateTime: new Date(startMs).toISOString() }, end: { dateTime: new Date(endMs).toISOString() } });
    await addEvent(`Call with ${mark.name}`, now - 100 * 60000, now - 70 * 60000);
    await addEvent(`Lunch with ${rita.name}`, now - 60 * 60000, now - 20 * 60000);
    await eod();
    await until(async () => (await all("select 1 from communications where calendar_event_id like 'auto:%' and contact_id = any($1)", [[mark.id, rita.id]])).length === 2, "the two meetings were not saved");
    const m = await one("select pipeline_item_id from communications where calendar_event_id like 'auto:%' and contact_id = $1", [mark.id]);
    const r = await one("select pipeline_item_id from communications where calendar_event_id like 'auto:%' and contact_id = $1", [rita.id]);
    assert(m.pipeline_item_id === d1.id, "the meeting with the broker of one deal is not on that deal");
    assert(r.pipeline_item_id === null, "the meeting with the person on two deals was put on a deal without asking");
    await eod(false);
    const row = page.getByTestId("activity-row").filter({ hasText: `Lunch with ${rita.name}` }).first();
    await row.getByTestId("activity-deal-ask").waitFor();
    await row.locator(`[data-testid=activity-deal-pick][data-deal="${d2.id}"]`).click();
    await until(async () => (await one("select pipeline_item_id from communications where calendar_event_id like 'auto:%' and contact_id = $1", [rita.id])).pipeline_item_id === d2.id, "the pick was not saved on the meeting");
  });

  // ---------- Release 2b (Bram, 2026-12-04 3:51 pm; claude/2026-12-04-report-counts-release-2b-build-plan.md) ----------
  const dealOf = async (sql, args) => (await one(sql, args))?.pipeline_item_id ?? null;
  await step("Log a call from a person's page: the Deal field starts on the person's one open deal and the call is saved on that deal; the outcome stays the person's next follow-up and the deal's next action is not changed", async () => {
    const before = await one("select next_action from pipeline_items where id = $1", [d1.id]);
    await open(`/work/people/${mark.id}`);
    await page.getByTestId("person-page-log-call").click();
    const field = page.getByTestId("call-deal");
    await until(async () => (await field.inputValue()) === d1.id, `the Deal field shows "${await field.inputValue().catch(() => "?")}"`);
    await page.getByTestId("call-said").fill("He will send the tax returns.");
    await page.getByTestId("call-next").fill("Check the tax returns arrived");
    if (SHOTS) await page.getByTestId("log-call-drawer").screenshot({ path: path.join(SHOTS, "deal-field.png") });
    await page.getByTestId("call-save").click();
    await until(async () => (await dealOf("select pipeline_item_id from communications where contact_id = $1 and method = 'call' and summary = 'He will send the tax returns.'", [mark.id])) === d1.id, "the call was not saved on the person's deal");
    assert((await one("select follow_up_note from contacts where id = $1", [mark.id])).follow_up_note === "Check the tax returns arrived", "the outcome is not the person's next follow-up");
    assert((await one("select next_action from pipeline_items where id = $1", [d1.id])).next_action === before.next_action, "the deal's next action changed");
  });

  await step("Log a meeting with a person on two deals: the Deal field starts on No deal and lists that person's deals first; the deal chosen is saved. A person on no deal: No deal, saved on the person only", async () => {
    await open(`/work/people/${rita.id}`);
    await page.getByTestId("person-page-log-meeting").click();
    const field = page.getByTestId("call-deal");
    await until(async () => (await field.locator("optgroup").count()) > 0, "the Deal field never listed the deals");
    assert((await field.inputValue()) === "", "the Deal field picked a deal for a person on two");
    const first = field.locator("optgroup").first();
    assert((await first.getAttribute("label")) === "This person's deals" && (await first.locator("option").count()) === 2, "the person's two deals are not listed first");
    await field.selectOption(d3.id);
    await page.getByTestId("call-said").fill("Walked through both listings.");
    await page.getByTestId("call-save").click();
    // A meeting at this moment may be the calendar lunch that ended 20 minutes ago: either way it is saved on the deal chosen.
    await until(async () => (await all("select 1 from communications where contact_id = $1 and summary = 'Walked through both listings.' and pipeline_item_id = $2", [rita.id, d3.id])).length === 1, "the meeting was not saved on the deal chosen");
    await open(`/work/people/${sam.id}`);
    await page.getByTestId("person-page-log-call").click();
    const none = page.getByTestId("call-deal");
    await until(async () => (await none.locator("optgroup").count()) > 0, "the Deal field never listed the deals");
    assert((await none.inputValue()) === "" && (await none.locator("optgroup").first().getAttribute("label")) === "Deals", "a person on no deal does not start on No deal with every deal listed");
    await page.getByTestId("call-said").fill("Asked who knows the owner.");
    await page.getByTestId("call-save").click();
    await until(async () => (await all("select 1 from communications where contact_id = $1 and summary = 'Asked who knows the owner.' and pipeline_item_id is null", [sam.id])).length === 1, "the call with no deal was not saved on the person only");
  });

  await step("End of day: a call with a person on no deal shows Link to deal; any open deal can be chosen from the list, and the call is then on that deal", async () => {
    await eod(false);
    const row = page.getByTestId("activity-row").filter({ hasText: `Call with ${sam.name}` }).first();
    const link = row.getByTestId("activity-deal-change");
    assert((await link.innerText()).trim() === "Link to deal", await link.innerText());
    await link.click();
    const other = row.getByTestId("activity-deal-other");
    assert((await other.locator("optgroup").first().getAttribute("label")) === "Deals", "the list has no Deals heading");
    if (SHOTS) await row.screenshot({ path: path.join(SHOTS, "link-to-deal.png") });
    await other.selectOption(d4.id);
    await until(async () => (await dealOf("select pipeline_item_id from communications where contact_id = $1 and summary = 'Asked who knows the owner.'", [sam.id])) === d4.id, "the deal chosen was not saved on the call");
    await eod(false);
    assert((await page.getByTestId("activity-row").filter({ hasText: `Call with ${sam.name}` }).first().getByTestId("activity-deal-change").innerText()).trim() === "Change deal", "the row does not read Change deal once it is on a deal");
  });

  await step("The Email window: the Deal field starts on the person's one open deal, and the email sent is saved on that deal", async () => {
    await open(`/work/people/${mark.id}`);
    await page.getByTestId("person-page-email").click();
    const field = page.getByTestId("compose-deal");
    await until(async () => (await field.inputValue()) === d1.id, "the Email window's Deal field is not on the person's deal");
    await page.getByTestId("compose-subject").fill("Tax returns");
    await page.locator("[contenteditable=true]").first().fill("Thanks for the call. Please send the three years of returns.");
    if (SHOTS) await page.getByTestId("compose-dialog").screenshot({ path: path.join(SHOTS, "email-deal-field.png") });
    await page.getByTestId("send-now").click();
    await page.getByTestId("send-confirm").click();
    await until(async () => (await dealOf("select pipeline_item_id from communications where contact_id = $1 and method = 'email' and subject = 'Tax returns'", [mark.id])) === d1.id, "the email was not saved on the deal");
    // The same email is now in Gmail's Sent mail: a new read must not bring it in a second time.
    await eod();
    assert((await all("select 1 from communications where subject = 'Tax returns'")).length === 1, "the email written in the app was brought in again from Gmail");
  });

  await step("Without the Gmail permission: End of day says emails from Gmail are not counted, with a Reconnect Google link; nothing else breaks; with the permission back the line is gone", async () => {
    await post("/__mode", { grantRead: false });
    await open("/api/google/connect");
    await eod();
    const note = page.getByTestId("activity-gmail-note");
    await note.waitFor({ timeout: 15000 });
    assert(/not counted yet/.test(await note.innerText()) && (await note.getByRole("link", { name: "Reconnect Google" }).getAttribute("href")) === "/settings", await note.innerText());
    if (SHOTS) await page.getByTestId("eod-activity").screenshot({ path: path.join(SHOTS, "reconnect-line.png") });
    assert((await page.getByTestId("activity-row").count()) > 0, "the activity rows are gone");
    await post("/__mode", { grantRead: true });
    await open("/api/google/connect");
    await eod();
    assert((await page.getByTestId("activity-gmail-note").count()) === 0, "the line is still there with the permission back");
  });

  await step("Before the database update (no push L columns): nothing is read from Gmail, End of day, Home and Targets open without an error, and End of day says the update is needed", async () => {
    await db.query("drop index if exists communications_sent_gmail_key");
    await db.query("alter table communications drop column sent_from_gmail");
    await db.query("alter table google_connections drop column sent_checked_at");
    const before = (await (await fetch(`${GOOGLE}/__sentmail`)).json()).searches.length;
    await eod(false);
    const note = page.getByTestId("activity-gmail-note");
    await note.waitFor({ timeout: 15000 });
    assert(/database update/.test(await note.innerText()), await note.innerText());
    assert((await (await fetch(`${GOOGLE}/__sentmail`)).json()).searches.length === before, "Gmail was read without the database update");
    for (const p of ["/work", "/work/targets", "/work/deals"]) {
      await open(p);
      assert(!(await page.getByText("Something went wrong").count()), `${p} shows an error`);
    }
  });

  await step("No page showed an error in the browser", async () => {
    assert(!errors.length, errors.slice(0, 3).join(" | "));
  });

  await browser.close();
  await db.end();
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
