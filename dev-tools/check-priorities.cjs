// LOCAL TESTING ONLY: Top priorities (Bram, 2026-11-15; claude/2026-11-15-report-redesign-build-plan.md, step 2).
// The card on Home (four tracks) and on Deals, Job search, Consulting and Rosara (their own track); "+ Choose" adds a
// record; the star pill on a record page moves it to a place or takes it off; the Priority card saves Why it fits, How
// strong and the Next decision, drafts Why it fits with the AI, and Mark decided writes a decision and clears the Next
// decision. A listing and a closed deal show no star. Screenshots go to SHOTS_DIR (default /tmp/priorities-shots).
// Needs a fresh local database and the built app with the stand-ins, on a weekday clock (see all-checks).
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { cookie } = require("./session.cjs");
const pg = require(path.join(__dirname, "..", "node_modules", "pg"));

const BASE = process.argv[2] || "http://localhost:3000";
const SHOTS = process.env.SHOTS_DIR || "/tmp/priorities-shots";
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
const ranks = async (kind) => (await all(`select i.name, i.priority_rank from pipeline_items i join pipelines p on p.id = i.pipeline_id where p.kind = $1 and i.priority_rank is not null order by i.priority_rank`, [kind])).map((r) => `${r.priority_rank}:${r.name}`).join(", ");
const idOf = async (name) => (await one("select id from pipeline_items where name = $1 order by created_at limit 1", [name])).id;

(async () => {
  await db.connect();
  fs.mkdirSync(SHOTS, { recursive: true });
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
  const card = () => page.getByTestId("top-priorities");
  const track = (kind) => card().locator(`[data-testid="priority-track"][data-kind="${kind}"]`);
  const picks = async (kind) => (await track(kind).getByTestId("pick-name").allInnerTexts()).join(" | ");
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

  await step("Sample data is loaded (with its picks: three deals, one job, one consulting lead, one Rosara project)", async () => {
    await open("/settings/data");
    if (!(await page.getByText("Sample data loaded").count()) && (await page.getByTestId("sample-load").count())) {
      const confirm = page.getByTestId("sample-confirm-real");
      if (await confirm.count()) await confirm.check();
      await page.getByTestId("sample-load").click();
      await page.getByText("Sample data loaded").first().waitFor({ timeout: 60000 });
    }
    assert((await ranks("acquisition")) === "1:Dalton Services, 2:Meridian Industrial Coatings, 3:Pinecrest Landscaping", await ranks("acquisition"));
  });

  await step("Home: Top priorities above the tiles, four tracks; Dalton is #1 with its stage, Hot, day N, Why and Next; one '+ Choose' slot under a track with fewer than three", async () => {
    await open("/work/next-actions");
    await card().waitFor({ timeout: 20000 });
    const kinds = await card().getByTestId("priority-track").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
    assert(kinds.join(",") === "acquisition,job,consulting,startup", kinds.join(","));
    // Closed by default (2026-11-16): each track's #1 only, no "+ Choose" under a track that has a pick; the area row sits
    // under the card. "Show all" opens it and the choice is kept on reload.
    assert((await card().getByTestId("priority-tracks").getAttribute("data-collapsed")) === "1", "the card is not closed by default");
    assert((await picks("acquisition")) === "Dalton Services" && !(await card().getByTestId("priority-choose").count()), `closed: ${await picks("acquisition")}`);
    const cardBottom = (await card().boundingBox()).y + (await card().boundingBox()).height;
    const areaTop = (await page.getByTestId("home-area").boundingBox()).y;
    assert(areaTop >= cardBottom, "the area row is not under Top priorities");
    await shot("home-closed");
    await card().getByTestId("priorities-toggle").click();
    await open("/work/next-actions");
    await card().waitFor({ timeout: 20000 });
    await until(async () => (await card().getByTestId("priority-tracks").getAttribute("data-collapsed")) === "0", "Show all was not kept on reload");
    assert((await picks("acquisition")) === "Dalton Services | Meridian Industrial Coatings | Pinecrest Landscaping", await picks("acquisition"));
    const d = track("acquisition").getByTestId("priority-pick").first();
    const t = (await d.innerText()).replace(/\s+/g, " ");
    assert(t.startsWith("1 Dalton Services") && t.includes("Broker call") && t.includes("Hot") && /day \d+/.test(t) && t.includes("Why: Recurring service contracts") && t.includes("Next: go or no-go on an LOI by"), t);
    assert(!(await track("acquisition").getByTestId("priority-choose").count()), "a slot under a full track");
    assert((await track("job").getByTestId("priority-choose").innerText()).includes("Choose a job"), "no job slot");
    assert((await picks("job")) === "Director of Operations, Harbor Health Partners", await picks("job"));
    assert((await picks("consulting")) === "Q1 site selection, Sullivan Wickley", await picks("consulting"));
    assert((await picks("startup")) === "Market research", await picks("startup"));
    assert((await track("acquisition").getByTestId("priority-count").innerText()) === "3 of 3", "count");
    // Picks side by side line up: every pick has the same height.
    const heights = await card().getByTestId("priority-pick").evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))]);
    assert(heights.length === 1, `pick heights ${heights.join(",")}`);
    const cardTop = (await card().boundingBox()).y;
    const tilesTop = (await page.getByTestId("home-tiles").boundingBox()).y;
    assert(cardTop < tilesTop, "the card is not above the tiles");
    await shot("home");
  });

  await step("Deals, Job search, Consulting and Rosara: the card shows the page's own track", async () => {
    for (const [p, kind] of [["/work/deals", "acquisition"], ["/work/jobs", "job"], ["/work/consulting", "consulting"], ["/work/rosara", "startup"]]) {
      await open(p);
      await card().waitFor({ timeout: 20000 });
      const kinds = await card().getByTestId("priority-track").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
      assert(kinds.join(",") === kind, `${p}: ${kinds.join(",")}`);
      if (kind === "acquisition") await shot("deals");
    }
  });

  await step("Job search: '+ Choose a job' lists the open jobs not picked yet; choosing Lumen makes it #2", async () => {
    await open("/work/jobs");
    await track("job").getByTestId("priority-choose").click();
    const list = page.getByTestId("priority-choices");
    await list.getByTestId("priority-choice").first().waitFor({ timeout: 15000 });
    const names = await list.getByTestId("priority-choice").allInnerTexts();
    assert(names.some((n) => n.includes("Lumen Industrial Holdings")) && !names.some((n) => n.includes("Harbor Health")) && !names.some((n) => n.includes("Atlas Freight")), names.join(" | "));
    await list.getByTestId("priority-find").fill("lumen");
    await list.getByTestId("priority-choice").filter({ hasText: "Lumen" }).click();
    await until(async () => (await ranks("job")) === "1:Harbor Health Partners, 2:Lumen Industrial Holdings", `jobs: ${await ranks("job")}`);
    await until(async () => (await picks("job")).includes("Lumen"), "Lumen is not on the card");
  });

  await step("Deal page: the star pill next to the stage; Meridian moved to #1 puts Dalton at #2 and Pinecrest at #3", async () => {
    await open(`/work/deals/${await idOf("Meridian Industrial Coatings")}`);
    const star = page.getByTestId("priority-star");
    assert((await star.innerText()).includes("Top priority · #2"), await star.innerText());
    await star.click();
    const menu = page.getByTestId("priority-menu");
    assert((await menu.innerText()).includes("now Dalton Services"), await menu.innerText());
    await menu.getByTestId("priority-place").first().click();
    await until(async () => (await ranks("acquisition")) === "1:Meridian Industrial Coatings, 2:Dalton Services, 3:Pinecrest Landscaping", `deals: ${await ranks("acquisition")}`);
    await until(async () => (await page.getByTestId("priority-star").innerText()).includes("#1"), "the pill did not change to #1");
    await shot("deal-page");
  });

  await step("Remove from top priorities: Pinecrest comes off; a deal that is not a pick shows 'Make a top priority'", async () => {
    await open(`/work/deals/${await idOf("Pinecrest Landscaping")}`);
    await page.getByTestId("priority-star").click();
    await page.getByTestId("priority-remove").click();
    await until(async () => (await ranks("acquisition")) === "1:Meridian Industrial Coatings, 2:Dalton Services", `deals: ${await ranks("acquisition")}`);
    await until(async () => (await page.getByTestId("priority-star").innerText()).includes("Make a top priority"), "no Make a top priority");
  });

  await step("Priority card: Why it fits, How strong and the Next decision save; a later date shows 'moved to' in amber on Home", async () => {
    const id = await idOf("Dalton Services");
    await open(`/work/deals/${id}`);
    const c = page.getByTestId("priority-card");
    // 2026-11-23: the word count under Why it fits turns amber past 24 words (the report's Upside line).
    await c.getByTestId("priority-why").fill("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five");
    await until(async () => (await c.getByTestId("priority-why-count").getAttribute("data-over")) === "1", "the word count did not turn amber past 24 words");
    assert((await c.getByTestId("priority-why-count").innerText()).startsWith("25 words"), await c.getByTestId("priority-why-count").innerText());
    await c.getByTestId("priority-why").fill("Service contracts · owner retiring · my field ops background");
    assert((await c.getByTestId("priority-why-count").getAttribute("data-over")) === "0" && (await c.getByTestId("priority-why-count").innerText()).startsWith("8 words"), await c.getByTestId("priority-why-count").innerText());
    await c.getByTestId("priority-strength-option").filter({ hasText: "Cold" }).click();
    await until(async () => (await one("select strength, why_fits from pipeline_items where id = $1", [id])).strength === "cold", "How strong not saved");
    assert((await one("select why_fits from pipeline_items where id = $1", [id])).why_fits === "Service contracts · owner retiring · my field ops background", "Why it fits not saved on leaving the box");
    const was = (await one("select next_decision_on::text d from pipeline_items where id = $1", [id])).d;
    const later = new Date(new Date(`${was}T12:00:00Z`).getTime() + 7 * 86400000).toISOString().slice(0, 10);
    await c.getByTestId("priority-next").fill("Go or no-go on the LOI");
    await c.getByTestId("priority-next-on").fill(later);
    await c.getByTestId("priority-next").click();
    await until(async () => (await one("select next_decision_on::text d, next_decision from pipeline_items where id = $1", [id])).d === later, "the date was not saved");
    await open("/work/next-actions");
    const pick = track("acquisition").getByTestId("priority-pick").filter({ hasText: "Dalton Services" });
    const next = pick.getByTestId("pick-next");
    assert((await next.getAttribute("data-amber")) === "1" && (await next.innerText()).includes("moved to"), await next.innerText());
    assert((await pick.getByTestId("pick-strength").innerText()).includes("Cold"), "Cold not on the card");
  });

  await step("Draft with AI fills Why it fits and saves it", async () => {
    const id = await idOf("Meridian Industrial Coatings");
    await open(`/work/deals/${id}`);
    const c = page.getByTestId("priority-card");
    const before = await c.getByTestId("priority-why").inputValue();
    await c.getByTestId("priority-draft").click();
    await until(async () => (await c.getByTestId("priority-why").inputValue()) !== before, "the box did not change");
    await until(async () => (await one("select why_fits from pipeline_items where id = $1", [id])).why_fits === (await c.getByTestId("priority-why").inputValue()), "the draft was not saved");
  });

  await step("Mark decided: a No-go with its line is saved for today, the Next decision is cleared, and the line shows under it", async () => {
    const id = await idOf("Meridian Industrial Coatings");
    await open(`/work/deals/${id}`);
    const c = page.getByTestId("priority-card");
    await c.getByTestId("priority-mark-decided").click();
    await c.getByTestId("priority-outcome").filter({ hasText: "No-go" }).click();
    await c.getByTestId("priority-decide-line").fill("Two customers are 60% of revenue");
    await c.getByTestId("priority-decide-save").click();
    await until(async () => !!(await one("select outcome from decisions where pipeline_item_id = $1", [id])), "no decision row");
    const d = await one("select outcome, line, decided_on::text as on_day from decisions where pipeline_item_id = $1", [id]);
    assert(d.outcome === "no_go" && d.line === "Two customers are 60% of revenue", JSON.stringify(d));
    const r = await one("select next_decision, next_decision_on from pipeline_items where id = $1", [id]);
    assert(r.next_decision === null && r.next_decision_on === null, JSON.stringify(r));
    await until(async () => (await page.getByTestId("priority-last-decision").innerText()).includes("no-go (Two customers are 60% of revenue)"), "the decision line is not shown");
  });

  await step("A listing shows no star and no Priority card; a closed pick leaves the card", async () => {
    const listing = await one("select id from pipeline_items where screened = false and status = 'open' limit 1");
    await open(`/work/deals/${listing.id}`);
    assert(!(await page.getByTestId("priority-star").count()) && !(await page.getByTestId("priority-card").count()), "a listing has the priority controls");
    await db.query("update pipeline_items set status = 'lost' where name = 'Dalton Services'");
    await open("/work/next-actions");
    assert((await picks("acquisition")) === "Meridian Industrial Coatings", await picks("acquisition"));
    await db.query("update pipeline_items set status = 'open' where name = 'Dalton Services'");
  });

  await step("Rosara project page: the star and the Priority card", async () => {
    const p = await one("select id from projects where name = 'Market research'");
    await open(`/work/rosara/${p.id}`);
    assert((await page.getByTestId("priority-star").innerText()).includes("#1"), "no #1 on Market research");
    await page.getByTestId("priority-card").waitFor();
  });

  await step("Work on now: 'Show less' closes Top priorities again, and it stays closed on reload", async () => {
    await open("/work/next-actions");
    await card().waitFor({ timeout: 20000 });
    await card().getByTestId("priorities-toggle").click();
    assert((await card().getByTestId("priority-tracks").getAttribute("data-collapsed")) === "1", "Show less did not close the card");
    await open("/work/next-actions");
    assert((await card().getByTestId("priority-tracks").getAttribute("data-collapsed")) === "1", "the card opened again on reload");
  });

  await step("Report (2026-11-16; release 4): Upside/Today/Next labels in the number's cobalt with gaps between lines; an unnamed listing shows without '00 '; an Edit box left open while the report changes saves nothing; the gray 'Edited' word never unticks; an Edit goes into every copy", async () => {
    const eod = async () => (await one("select report_edits from end_of_day order by day desc limit 1")) || { report_edits: {} };
    const pick = await one("select p.id, p.name, p.company_name, p.why_fits, p.owner_id from pipeline_items p where p.priority_rank = 1 and p.status = 'open' and p.pipeline_id = (select id from pipelines where kind = 'acquisition' limit 1)");
    await db.query("update pipeline_items set company_name = null, name = '00 Commercial Test Services', why_fits = 'Steady testing demand from regulated industries' where id = $1", [pick.id]);
    // Release 4: the report lists the records worked on today, so the pick gets an hour of work today (the app's clock).
    await db.query("insert into communications (owner_id, occurred_at, method, direction, pipeline_item_id, subject, call_minutes) values ($1, $2, 'other', 'outgoing', $3, 'Deal structure review', 60)", [pick.owner_id, new Date().toISOString(), pick.id]);
    await open("/work/end-of-day");
    await page.getByTestId("report-view").click();
    const prev = page.getByTestId("report-preview");
    await prev.waitFor();
    const html = await prev.innerHTML();
    // Layout H (2026-11-23): gray labels in their own column, on the same baseline as their text; Upside under Today and Next.
    assert(/vertical-align:\s*baseline[^>]*>Today<\/td>/.test(html) && /vertical-align:\s*baseline[^>]*>Upside<\/td>/.test(html) && html.indexOf(">Today</td>") < html.indexOf(">Upside</td>"), "the Today and Upside labels are not in their baseline-aligned column, or Upside is above Today");
    assert(!html.includes(">Why:<") && !html.includes(">Now:<"), "the report still shows Why or Now");
    const text = (await prev.innerText()).replace(/\s+/g, " ");
    assert(text.includes("Commercial Test Services") && !text.includes("00 Commercial Test Services"), "the '00 ' start shows to partners");
    const sec = (k) => page.locator(`[data-testid=report-section][data-section=${k}]`);
    // 2026-11-23: Acquisition keeps its cards. No section Edit; each card has "Edit Today line", which changes that
    // record's Today line only and leaves the cards, the Upside and the pipeline card in place.
    assert((await sec("acquisition").getByTestId("section-edit").count()) === 0, "Acquisition still has the section Edit that turns the cards into plain text");
    const cards = sec("acquisition").getByTestId("worked-card");
    assert((await cards.count()) >= 1 && (await sec("acquisition").getByTestId("today-line-edit").count()) === (await cards.count()), "every card needs Edit Today line");
    const card = cards.filter({ hasText: "Commercial Test Services" });
    await card.getByTestId("today-line-edit").click();
    const todayWas = await card.getByTestId("today-line-text").inputValue();
    assert(todayWas && (await card.innerText()).includes(todayWas), `the box does not open with the record's Today line: ${todayWas}`);
    await card.getByTestId("today-line-text").fill("walked the owner through the deal structure");
    await card.getByTestId("today-line-save").click();
    await until(async () => Object.values((((await eod()).report_edits || {})._drafts || {}).today || {}).some((n) => n.text === "walked the owner through the deal structure" && n.ai === false), "the Today line edit was not saved");
    await until(async () => (await card.innerText()).includes("walked the owner through the deal structure"), "the card does not show the new Today line");
    assert((await sec("acquisition").locator("[data-worked='1']").count()) === (await cards.count()) && (await sec("acquisition").getAttribute("data-edited")) === "0" && (await card.innerText()).includes("Upside"), "the section lost its cards after the Today line edit");
    // A Today line box open on a card while the record changes: closing asks nothing and saves no edit.
    await card.getByTestId("today-line-edit").click();
    await card.getByTestId("today-line-text").waitFor();
    await db.query("update pipeline_items set next_action = 'Call the owner about the lease' where id = $1", [pick.id]);
    await sec("tomorrow").getByTestId("section-include").uncheck();
    await page.waitForTimeout(2000);
    await sec("tomorrow").getByTestId("section-include").check();
    await page.waitForTimeout(1500);
    await page.getByTestId("report-window-close").click();
    await page.waitForTimeout(800);
    assert(!(await page.getByTestId("unsaved-warning").count()), "closing asked to save text that was never typed");
    const e1 = (await eod()).report_edits || {};
    assert(!(e1._section_edits && e1._section_edits.acquisition) && !Object.values(e1).some((v) => v && v.edits && v.edits.acquisition), `an edit was saved: ${JSON.stringify(e1)}`);
    // A real Edit: saved once for the day; the gray 'Edited' word does not untick the section when clicked.
    await page.getByTestId("report-view").click();
    await prev.waitFor();
    await sec("tomorrow").getByTestId("section-edit").click();
    await sec("tomorrow").getByTestId("section-edit-text").fill("Edited line for every copy");
    await sec("tomorrow").getByTestId("section-edit-save").click();
    await page.waitForTimeout(1500);
    await sec("tomorrow").getByTestId("section-edited-mark").click();
    await page.waitForTimeout(800);
    assert((await sec("tomorrow").getAttribute("data-included")) === "1", "a click on 'Edited' unticked the section");
    const e2 = (await eod()).report_edits || {};
    assert(e2._section_edits && e2._section_edits.tomorrow === "Edited line for every copy", JSON.stringify(e2));
    const other = page.locator("[data-testid=report-tab]").nth(1);
    if (await other.count()) {
      await other.click();
      await page.waitForTimeout(1000);
      assert((await prev.innerText()).includes("Edited line for every copy"), "the Edit is not in the other partner's copy");
    }
    await page.getByTestId("report-window-close").click();
    await db.query("update pipeline_items set name = $2, company_name = $3, why_fits = $4 where id = $1", [pick.id, pick.name, pick.company_name, pick.why_fits]);
  });

  await step("Log a meeting (2026-11-16): next to Log a call on a person's page; saved as a meeting on the timeline; End of day counts calls and meetings together with the split", async () => {
    const mark = await one("select id from contacts where name = 'Mark Reed'");
    await open(`/work/people/${mark.id}`);
    await page.getByTestId("person-page-log-meeting").click();
    const d = page.getByTestId("log-meeting-drawer");
    await d.waitFor();
    assert((await d.innerText()).includes("Log a meeting") && (await d.getByTestId("call-minutes").inputValue()) === "60", "the meeting window");
    // The app's today (the test clock), not the database's: the check runs on the same clock as the app.
    const day = { d: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()) };
    await d.getByTestId("call-when").fill(`${day.d}T11:00`);
    await d.getByTestId("call-said").fill("Coffee on East Tennessee owners");
    await d.getByTestId("call-save").click();
    await Promise.race([d.getByTestId("call-overlap").waitFor({ timeout: 5000 }).then(() => d.getByTestId("call-overlap-anyway").click()), d.waitFor({ state: "detached", timeout: 5000 })]).catch(() => {}); // 2026-11-24: the overlap warning, at some times of day
    await until(async () => !!(await one("select id from communications where contact_id = $1 and method = 'meeting' and subject = 'Meeting with Mark Reed'", [mark.id])), "the meeting was not saved");
    await open(`/work/people/${mark.id}`);
    assert((await page.locator("main").innerText()).includes("Meeting with Mark Reed, 60 min"), "the timeline does not show the meeting");
    await open("/work/end-of-day");
    const tile = page.locator("[data-testid=eod-today-part][data-key=calls]");
    const t = (await tile.innerText()).replace(/\s+/g, " ");
    assert(/calls and meetings|call or meeting/i.test(t) && /\b1 meeting\b/i.test(t), `the tile reads: ${t}`);
  });

  await step("Today's activity (release 3b): End of day lists the day (the meeting logged above); + Log work adds a row; Drop grays a row and is kept with the day; Keep brings it back", async () => {
    await open("/work/end-of-day");
    const card = page.getByTestId("eod-activity");
    await card.waitFor();
    const rows = card.getByTestId("activity-row");
    assert((await card.innerText()).includes("Meeting with Mark Reed"), "the logged meeting is not in Today's activity");
    await card.getByTestId("activity-add").click();
    const d = page.getByTestId("log-work-drawer");
    await d.waitFor();
    await d.getByTestId("work-text").fill("Market research on two new listings");
    await d.getByTestId("work-minutes").selectOption("45");
    await d.getByTestId("work-save").click();
    await until(async () => (await card.innerText()).includes("Market research on two new listings, 45 min"), "the logged work is not in the list");
    const work = rows.filter({ hasText: "Market research on two new listings" });
    assert((await work.getAttribute("data-kind")) === "work", "the row is not Work");
    await work.getByTestId("activity-toggle").click();
    await until(async () => (await work.getAttribute("data-off")) === "1", "Drop did not gray the row");
    const id = await work.getAttribute("data-id");
    await until(async () => ((await one("select report_edits from end_of_day order by day desc limit 1")).report_edits._activity_dropped || []).includes(id), "the drop was not saved");
    await open("/work/end-of-day");
    const again = page.getByTestId("eod-activity").getByTestId("activity-row").filter({ hasText: "Market research on two new listings" });
    assert((await again.getAttribute("data-off")) === "1", "the drop was not kept on reload");
    await again.getByTestId("activity-toggle").click();
    await until(async () => !((await one("select report_edits from end_of_day order by day desc limit 1")).report_edits._activity_dropped || []).includes(id), "Keep did not save");
    await page.getByTestId("activity-calendar-note").waitFor();
    await until(async () => !(await page.getByTestId("activity-calendar-note").innerText()).includes("Reading your calendar"), "the calendar part never finished");
    const w = await one("select method, subject, call_minutes from communications where subject = 'Market research on two new listings'");
    assert(w && w.method === "other" && w.call_minutes === 45, JSON.stringify(w));
  });

  await step("Contact timeline (release 3c): Gmail threads with the person appear a moment after the page (read-only, Open in Gmail); the filter shows All, App only, Emails, Calls and meetings", async () => {
    await open("/api/google/connect");
    const mark = await one("select id from contacts where name = 'Mark Reed'");
    await open(`/work/people/${mark.id}`);
    const card = page.getByTestId("person-timeline");
    await until(async () => (await card.innerText()).includes("Gmail: Owners selling in 2027"), "the Gmail thread did not show");
    assert((await card.getByTestId("timeline-link").filter({ hasText: "Open in Gmail" }).count()) >= 1, "no Open in Gmail link");
    const pick = async (k) => {
      await card.locator(`[data-testid=timeline-filter-option][data-key=${k}]`).click();
      await page.waitForTimeout(300);
      return (await card.getByTestId("timeline-events").innerText()).replace(/\s+/g, " ");
    };
    const app = await pick("app");
    assert(!app.includes("Gmail:") && app.includes("Meeting with Mark Reed"), `App only: ${app.slice(0, 300)}`);
    const mails = await pick("email");
    assert(mails.includes("Gmail:") && !mails.includes("Meeting with Mark Reed"), `Emails: ${mails.slice(0, 300)}`);
    const calls = await pick("calls");
    assert(calls.includes("Meeting with Mark Reed") && !calls.includes("Gmail:"), `Calls and meetings: ${calls.slice(0, 300)}`);
    await pick("all");
    const incoming = page.getByTestId("incoming-empty");
    if (await incoming.count()) assert((await incoming.innerText()).includes("Replies to your reports and to emails sent from the app show here."), "the Incoming wording");
  });

  await step("The new daily report (release 4; layout H 2026-11-23): '<Track> · N deals worked on today' lists only records with kept activity; the six day counts under the opening; Today, Next, then Upside; the Today line typed on End of day shows; Drop takes a record out; the subject has the day's counts", async () => {
    const pick = await one("select p.id, p.name, p.company_name from pipeline_items p where p.priority_rank = 1 and p.status = 'open' and p.pipeline_id = (select id from pipelines where kind = 'acquisition' limit 1)");
    const name = pick.company_name || pick.name;
    await open("/work/end-of-day");
    const lines = page.getByTestId("eod-today-lines");
    await lines.waitFor({ timeout: 20000 });
    const line = lines.getByTestId("today-line").filter({ hasText: name });
    assert(await line.count(), `${name} has no Today line on End of day`);
    await line.getByTestId("today-input").fill("about an hour on the deal structure");
    await page.getByTestId("opening-input").click();
    await until(async () => Object.values(((await one("select report_edits from end_of_day order by day desc limit 1")).report_edits._drafts || {}).today || {}).some((n) => n.text === "about an hour on the deal structure"), "the Today line was not saved");
    await open("/work/end-of-day");
    await page.getByTestId("report-view").click();
    const prev = page.getByTestId("report-preview");
    await prev.waitFor();
    let text = (await prev.innerText()).replace(/\s+/g, " ");
    assert(/Acquisition · \d+ deals? worked on today/i.test(text), `no Acquisition track: ${text.slice(0, 300)}`);
    assert(!/top priorities/i.test(text), "a track still reads 'top priorities'");
    assert(/top priority/.test(text), "the pick has no 'top priority' mark");
    assert(text.includes("Today about an hour on the deal structure"), "the typed Today line is not in the report");
    for (const label of ["Listings reviewed", "Deals added", "Deals moved", "Brokers contacted", "Calls and meetings", "Network outreach"]) assert(text.includes(label), `the day counts have no ${label}`);
    const html = await prev.innerHTML();
    assert(html.indexOf("data-today-box") > -1 && html.indexOf("data-today-box") < html.search(/Acquisition · \d+ deals? worked on today/i), "the day counts are not under the opening");
    const block = html.slice(html.indexOf(name.replace(/^00 /, "").replace(/&/g, "&amp;")));
    assert(block.indexOf(">Today</td>") > -1 && block.indexOf(">Today</td>") < block.indexOf(">Upside</td>"), "Upside is not under Today");
    await shot("report-release4");
    await page.getByTestId("report-window-close").click();
    // Drop every row about the pick: it leaves the report.
    const card = page.getByTestId("eod-activity");
    const rows = card.getByTestId("activity-row").filter({ hasText: name });
    const n = await rows.count();
    assert(n >= 1, "no activity row names the pick");
    const ids = [];
    for (let k = 0; k < n; k++) {
      ids.push(await rows.nth(k).getAttribute("data-id"));
      await rows.nth(k).getByTestId("activity-toggle").click();
      await until(async () => (await rows.nth(k).getAttribute("data-off")) === "1", "Drop did not gray the row");
    }
    await until(async () => {
      const saved = (await one("select report_edits from end_of_day order by day desc limit 1")).report_edits._activity_dropped || [];
      return ids.every((id) => saved.includes(id));
    }, "the drops were not saved");
    await open("/work/end-of-day");
    await page.getByTestId("report-view").click();
    await prev.waitFor();
    text = (await prev.innerText()).replace(/\s+/g, " ");
    assert(!text.includes("Today about an hour on the deal structure"), "a dropped record is still in the report");
    await page.getByTestId("report-window-close").click();
    await db.query("update end_of_day set report_edits = report_edits - '_activity_dropped' where day = (select max(day) from end_of_day)");
  });

  await step("Log a meeting on Contacts rows and Home's Contacts tile (2026-11-17): the meeting window opens from the row, saves a meeting, and the row says 'Meeting logged, 60 min'", async () => {
    await open("/work/people?view=people");
    const row = page.getByTestId("person-row").first();
    await row.waitFor({ timeout: 20000 });
    const who = await row.getAttribute("data-person");
    assert(await row.getByTestId("row-log-call").count(), "the row lost Log a call");
    await row.getByTestId("row-log-meeting").click();
    const d = page.getByTestId("log-meeting-drawer");
    await d.waitFor();
    assert((await d.innerText()).includes("Log a meeting") && (await d.getByTestId("call-minutes").inputValue()) === "60", "the meeting window");
    await d.getByTestId("call-said").fill("Coffee about two referrals");
    await d.getByTestId("call-save").click();
    // 2026-11-24: at a time of day that overlaps a calendar meeting with someone else, the window warns first.
    await Promise.race([d.getByTestId("call-overlap").waitFor({ timeout: 5000 }).then(() => d.getByTestId("call-overlap-anyway").click()), d.waitFor({ state: "detached", timeout: 5000 })]).catch(() => {});
    await until(async () => !!(await one("select id from communications where contact_id = $1 and method = 'meeting' and subject like 'Meeting with %'", [who])), "the meeting was not saved");
    await until(async () => (await page.locator(`[data-testid=person-row][data-person="${who}"]`).innerText()).includes("Meeting logged, 60 min"), "the row does not say Meeting logged");
    await open("/work/people?view=follow");
    const fRow = page.getByTestId("person-row").first();
    if (await fRow.count()) assert(await fRow.getByTestId("row-log-meeting").count(), "Follow-ups rows have no Log a meeting");
    await shot("people-log-meeting");
    await open("/work/next-actions");
    const homeBtn = page.getByTestId("home-person-log-meeting").first();
    if (await homeBtn.count()) {
      await homeBtn.click();
      const hd = page.getByTestId("log-meeting-drawer");
      await hd.waitFor();
      assert((await hd.innerText()).includes("From Home"), "the Home meeting window");
      await shot("home-log-meeting");
      await page.keyboard.press("Escape");
    } else console.log("     (nobody is due today on Home's Contacts tile; the button was checked on Contacts only)");
  });

  await step("Check today's counts (Bram, 2026-12-03): six tiles in the report's order; the pipeline card reads Stage, Worked today, New this week, In process; a tick saves work on the deal, the deal leaves the list and Worked today goes up by one; Counts are right folds the card and stays folded", async () => {
    await open("/work/end-of-day");
    const card = page.getByTestId("counts-check");
    await card.waitFor();
    if (await page.getByTestId("counts-open").count()) await page.getByTestId("counts-open").click();
    const labels = await card.getByTestId("count-tile").evaluateAll((els) => els.map((e) => e.dataset.label));
    assert(labels.join("|") === "Listings reviewed|Deals added|Deals moved|Brokers contacted|Calls and meetings|Network outreach", labels.join("|"));
    // The Acquisition pipeline card in the report window: its headings, and the sum of Worked today.
    const pipeline = async () => {
      await page.getByTestId("report-view").click();
      const prev = page.getByTestId("report-preview");
      await prev.waitFor();
      const pipe = prev.locator('[data-pipeline="1"]').first();
      const text = (await pipe.innerText()).replace(/\s+/g, " ");
      const worked = (await pipe.locator("[data-col=worked]").allInnerTexts()).reduce((a, b) => a + Number(b), 0);
      await page.getByTestId("report-window-close").click();
      await page.getByTestId("report-window").waitFor({ state: "hidden" });
      return { text, worked };
    };
    const before = await pipeline();
    assert(/STAGE WORKED TODAY NEW THIS WEEK IN PROCESS/i.test(before.text) && /This week counts from \w+day\./.test(before.text), before.text);
    const row = card.getByTestId("quiet-row").first();
    const id = await row.getAttribute("data-id");
    const acq = await one("select 1 as ok from pipeline_items i join pipelines p on p.id = i.pipeline_id where i.id = $1 and p.kind = 'acquisition'", [id]);
    assert(acq, "the first record with nothing recorded today is not an acquisition deal");
    await row.getByTestId("quiet-text").fill("Read the CIM and listed questions");
    assert(await row.locator("input[type=checkbox]").isChecked(), "typing a line did not tick the row");
    await card.getByTestId("quiet-save").click();
    await until(async () => (await one("select count(*)::int as n from communications where pipeline_item_id = $1 and method = 'other' and subject = 'Read the CIM and listed questions'", [id])).n === 1, "the tick was not saved as work on the deal");
    await until(async () => (await card.locator(`[data-testid=quiet-row][data-id="${id}"]`).count()) === 0, "the deal is still in the list after the save");
    const after = await pipeline();
    assert(after.worked === before.worked + 1, `Worked today went from ${before.worked} to ${after.worked}`);
    await card.getByTestId("counts-ok").click();
    await page.getByTestId("counts-folded").waitFor();
    await open("/work/end-of-day");
    await page.getByTestId("counts-folded").waitFor();
    await page.getByTestId("counts-open").click();
    await card.getByTestId("count-tile").first().waitFor();
  });

  await step("Show or hide deals and Apply to all partners (Bram, 2026-12-04): the link reads 'Show or hide deals'; 'Edit Today line' sits clear of its card; every deal hidden reads the track's name alone; a change on one partner's copy asks who else gets it, and Apply sets the other copy the same way without adding the section", async () => {
    await open("/work/end-of-day");
    await page.getByTestId("report-view").click();
    await page.getByTestId("report-preview").waitFor();
    const sec = page.locator("[data-testid=report-section][data-section=acquisition]");
    await sec.waitFor();
    assert((await sec.getByTestId("section-change").innerText()).trim() === "Show or hide deals", "the link does not read Show or hide deals");
    assert((await page.getByTestId("report-window").innerText()).match(/(^|\n)Change(\n|$)/) === null, "a link still reads Change");
    // The gap between the bottom of each card and its Edit Today line link.
    const gaps = await sec.locator("[data-testid=worked-card]").evaluateAll((els) => els.map((el) => Math.round(el.querySelector("[data-testid=today-line-edit]").getBoundingClientRect().top - el.querySelector("table[data-worked]").getBoundingClientRect().bottom)));
    assert(gaps.length >= 1 && gaps.every((g) => g >= 6 && g <= 14), `the gap above Edit Today line: ${gaps.join(", ")}`);
    const tabs = await page.locator("[data-testid=report-tab]").evaluateAll((els) => els.map((e) => e.dataset.partner));
    const title = async () => (await sec.locator("label span").first().innerText()).trim();
    assert(/^Acquisition · \d+ deals? worked on today$/i.test(await title()), `heading: ${await title()}`);
    // Hide every deal on the first partner's copy.
    await sec.getByTestId("section-change").click();
    const opts = sec.locator("[data-testid=picker-option]");
    const ids = await opts.evaluateAll((els) => els.map((e) => e.dataset.id));
    for (let k = 0; k < ids.length; k++) await opts.nth(k).locator("input").uncheck();
    await until(async () => /^Acquisition$/i.test(await title()), `the heading with every deal hidden: ${await title()}`);
    // The tick list's title in plain words, and the pipeline card still shows, as the email sends it.
    assert((await sec.getByTestId("section-picker").innerText()).includes(`Deals shown today · 0 of ${ids.length}`), `the tick list's title: ${(await sec.getByTestId("section-picker").innerText()).slice(0, 80)}`);
    await until(async () => (await sec.locator("[data-pipeline]").count()) === 1, "the pipeline card does not show with every deal hidden");
    const edits = async () => (await one("select report_edits from end_of_day order by day desc limit 1")).report_edits || {};
    const partnerId = async (first) => (await one("select id from contacts where name like $1 order by created_at limit 1", [`${first} %`])).id;
    if (tabs.length > 1) {
      const offer = sec.getByTestId("apply-offer");
      await offer.waitFor();
      assert((await offer.getByTestId("apply-offer-text").innerText()).trim() === `Changed on ${tabs[0]}'s report only. Apply to:`, `offer: ${await offer.innerText()}`);
      assert((await offer.getByTestId("apply-offer-one").allInnerTexts()).join("|") === tabs.slice(1).join("|"), "the offer does not name each other partner");
      assert((await offer.getByTestId("apply-offer-all").count()) === (tabs.length > 2 ? 1 : 0), "All partners shows only with two or more other partners");
      assert((await offer.getByTestId("apply-offer-close").innerText()).trim() === `${tabs[0]} only`, "no '<partner> only' choice");
      const otherId = await partnerId(tabs[1]);
      const before = (await edits())[otherId] || {};
      await offer.locator(`[data-testid=apply-offer-one][data-partner="${tabs[1]}"]`).click();
      await until(async () => {
        const o = (await edits())[otherId];
        return !!o && !!o.hidden && ids.every((id) => (o.hidden.acquisition || []).includes(id));
      }, "Apply did not hide the deals on the other partner's copy");
      const after = (await edits())[otherId];
      assert(JSON.stringify(after.include || {}) === JSON.stringify(before.include || {}), `Apply changed the other partner's sections: ${JSON.stringify(after)}`);
      // Everything shown again, applied again: the other copy is as it was.
      for (let k = 0; k < ids.length; k++) await opts.nth(k).locator("input").check();
      await sec.getByTestId("apply-offer").locator(`[data-testid=apply-offer-one][data-partner="${tabs[1]}"]`).click();
      await until(async () => !(((await edits())[otherId] || {}).hidden || {}).acquisition, "Apply did not show the deals again on the other partner's copy");
      // A section unticked asks too; '<partner> only' closes the row and nothing else changes.
      await sec.getByTestId("picker-done").click();
      await sec.getByTestId("section-include").uncheck();
      await sec.getByTestId("apply-offer").getByTestId("apply-offer-close").click();
      assert((await sec.getByTestId("apply-offer").count()) === 0, "'<partner> only' did not close the row");
      await sec.getByTestId("section-include").check();
      await sec.getByTestId("apply-offer").getByTestId("apply-offer-close").click();
    } else {
      for (let k = 0; k < ids.length; k++) await opts.nth(k).locator("input").check();
      await sec.getByTestId("picker-done").click();
    }
    await until(async () => /worked on today$/i.test(await title()), "the deals did not show again");
    // The last save has landed before the window closes: no section is left out on any copy.
    await until(async () => Object.entries(await edits()).every(([k, v]) => k.startsWith("_") || !v || !v.include || !("acquisition" in v.include)), "the section's box was not saved as ticked again");
    await page.getByTestId("report-window-close").click();
  });

  await step("No page showed an error in the browser", async () => {
    assert(errors.length === 0, errors.slice(0, 3).join("\n"));
  });

  await browser.close();
  await db.end();
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
