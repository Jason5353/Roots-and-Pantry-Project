// Admin → Families (3 Dec 2026, mock-ups https://claude.ai/artifact/E5WqA2e29VUgsu6JAjcguD).
// Staff (owner + moderators) see each family book's name, its people as numbers, its area (postcode
// district) and its admins' names and emails, so they can give support and keep the service safe.
// Never shown here: recipes, photos, shopping lists, favourites, children's or members' names, members' emails.
// Opening a family, emailing its admins, pausing and deleting are all written to the audit log.
import { html, raw, now, clean } from './util.js';
import { sendEmail, rateLimit, audit } from './services.js';
import { adminPage } from './admin.js';
import { milesBetween } from './directory.js';
import { deleteGroup, bookTitle } from './family.js';

const DAY = 86400;
const PAGE = 25;
const NEAR = 200; // fair use is 250 recipes and 250 photos; 80% counts as near the limit
const LOCAL_MILES = 15;
const SHOWS = { all: 'All families', active: 'Active (signed in within 30 days)', inactive: 'Inactive (no sign-in for 90 days)', near: 'Near the fair-use limit', paused: 'Paused' };
const back = (to) => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
const fmtDate = (ts) => new Date(ts * 1000).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (ts) => new Date(ts * 1000).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (ts) => {
  if (!ts) return 'Never';
  const d = Math.floor((now() - ts) / DAY);
  return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`;
};

// One row per family with its numbers. Wrapped so the filters can use the computed columns.
const FAMILY_ROWS = `SELECT * FROM (SELECT g.id, g.name, g.created_at, g.area_district, g.paused_at,
    (SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id) AS people,
    (SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id AND m.age_band = 'adult') AS adults,
    (SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id AND m.role = 'admin') AS admins,
    (SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id AND m.age_band IN ('13-15', '16-17')) AS teens,
    (SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id AND m.age_band = 'under13') AS kids,
    (SELECT COUNT(*) FROM recipes r WHERE r.group_id = g.id) AS recipes,
    (SELECT COUNT(*) FROM recipes r WHERE r.group_id = g.id AND r.photo_key IS NOT NULL)
      + (SELECT COUNT(*) FROM family_photos p WHERE p.group_id = g.id) AS photos,
    (SELECT MAX(u.last_login_at) FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = g.id) AS last_active,
    (SELECT group_concat(lower(u.email), ' ') FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = g.id AND m.role = 'admin') AS admin_emails
  FROM family_groups g) f`;

function filterSql(show, t) {
  return {
    active: [`f.last_active > ?`, [t - 30 * DAY]],
    inactive: [`(f.last_active IS NULL OR f.last_active < ?)`, [t - 90 * DAY]],
    near: [`(f.recipes >= ${NEAR} OR f.photos >= ${NEAR})`, []],
    paused: ['f.paused_at IS NOT NULL', []],
  }[show] || ['1', []];
}

const tabs = (current) => html`<nav class="viewtabs" aria-label="Families view">
  <a href="/admin/families" ${current === 'list' ? raw('aria-current="page"') : ''}>List</a>
  <a href="/admin/families/areas" ${current === 'areas' ? raw('aria-current="page"') : ''}>By area</a>
</nav>`;

const intro = html`<p class="sub">Family books on Roots &amp; Pantry. You see each book's name, its people in numbers, its area and how to reach its admins. Recipes, photos, lists and children's names stay private to the family.</p>`;

// ---------- the list ----------
export async function familyList(request, env, user, url) {
  const t = now();
  const q = clean(url.searchParams.get('q'), 80).toLowerCase();
  const show = SHOWS[url.searchParams.get('show')] ? url.searchParams.get('show') : 'all';
  const area = /^[A-Z]{1,2}[0-9][A-Z0-9]?$|^none$/.test(url.searchParams.get('area') || '') ? url.searchParams.get('area') : '';
  const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const [fw, fb] = filterSql(show, t);
  const where = [fw];
  const binds = [...fb];
  if (q) { where.push("(lower(f.name) LIKE ? OR f.admin_emails LIKE ?)"); binds.push(`%${q}%`, `%${q}%`); }
  if (area) { where.push(area === 'none' ? 'f.area_district IS NULL' : 'f.area_district = ?'); if (area !== 'none') binds.push(area); }
  const rows = await env.DB.prepare(`${FAMILY_ROWS} WHERE ${where.join(' AND ')} ORDER BY f.created_at DESC LIMIT ${PAGE + 1} OFFSET ${(pageNo - 1) * PAGE}`)
    .bind(...binds).all().then((r) => r.results);
  const more = rows.length > PAGE;
  const totals = await env.DB.prepare(`SELECT COUNT(*) AS books,
      SUM(CASE WHEN f.last_active > ? THEN 1 ELSE 0 END) AS active,
      SUM(f.people) AS people, SUM(f.adults) AS adults, SUM(f.teens) AS teens, SUM(f.kids) AS kids,
      SUM(CASE WHEN f.recipes >= ${NEAR} OR f.photos >= ${NEAR} THEN 1 ELSE 0 END) AS near
    FROM (${FAMILY_ROWS}) f`).bind(t - 30 * DAY).first();
  const link = (p) => {
    const s = new URLSearchParams();
    if (q) s.set('q', q);
    if (show !== 'all') s.set('show', show);
    if (area) s.set('area', area);
    if (p > 1) s.set('page', p);
    return `/admin/families${s.toString() ? `?${s}` : ''}`;
  };
  const stat = (n, l) => html`<li class="stat"><span class="n">${n || 0}</span><span class="l">${l}</span></li>`;
  const flag = (f) => (f.paused_at ? html` <span class="tag tag-red">Paused</span>`
    : f.recipes >= NEAR || f.photos >= NEAR ? html` <span class="tag">Near limit</span>`
      : !f.last_active || f.last_active < t - 90 * DAY ? html` <span class="tag tag-grey">Inactive</span>` : '');
  return adminPage(env, user, {
    title: 'Families', section: 'families',
    body: html`<h1>Families</h1>
      ${tabs('list')}
      ${intro}
      <ul class="stats famstats">
        ${stat(totals.books, 'family books')}
        ${stat(totals.active, 'active (signed in within 30 days)')}
        ${stat(totals.people, `people (${totals.adults || 0} adults, ${totals.teens || 0} teens, ${totals.kids || 0} under 13)`)}
        ${stat(totals.near, 'near the fair-use limit')}
      </ul>
      <form method="get" action="/admin/families" class="famsearch">
        <div class="field"><label for="q">Search by family name or an admin's email</label>
          <input id="q" name="q" value="${q}" maxlength="80" autocomplete="off" /></div>
        <div class="field"><label for="show">Show</label>
          <select id="show" name="show">${Object.entries(SHOWS).map(([k, v]) => html`<option value="${k}" ${k === show ? raw('selected') : ''}>${v}</option>`)}</select></div>
        ${area ? html`<input type="hidden" name="area" value="${area}" />` : ''}
        <button class="btn btn-ghost" type="submit">Search</button>
      </form>
      ${area ? html`<p class="note">Showing families in <b>${area === 'none' ? 'no area yet' : area}</b>. <a href="${link(1).replace(/[?&]area=[^&]*/, '')}">Show every area</a></p>` : ''}
      ${rows.length ? html`<div class="tablebox"><table class="stats famtable">
        <thead><tr><th scope="col">Family book</th><th scope="col">People</th><th scope="col">Adults · admins</th><th scope="col">Teens</th><th scope="col">Under 13</th><th scope="col">Area</th><th scope="col">Recipes · photos</th><th scope="col">Last active</th><th scope="col">Started</th></tr></thead>
        <tbody>${rows.slice(0, PAGE).map((f) => html`<tr>
          <td><a href="/admin/families/${f.id}"><b>${bookTitle(f.name)}</b></a>${flag(f)}</td>
          <td>${f.people}</td><td>${f.adults} · ${f.admins}</td><td>${f.teens}</td><td>${f.kids}</td>
          <td>${f.area_district || html`<span class="muted">Not set</span>`}</td>
          <td>${f.recipes} · ${f.photos}</td><td>${ago(f.last_active)}</td><td>${fmtDate(f.created_at)}</td>
        </tr>`)}</tbody></table></div>` : html`<p>No families match.</p>`}
      <p class="pager">${pageNo > 1 ? html`<a class="btn btn-ghost btn-sm" href="${link(pageNo - 1)}">Newer</a>` : ''} ${more ? html`<a class="btn btn-ghost btn-sm" href="${link(pageNo + 1)}">Older</a>` : ''}</p>
      <p class="note">Newest first, ${PAGE} to a page. Opening a family is written to the audit log.</p>`,
  });
}

// ---------- by area ----------
async function areaData(env) {
  const fams = await env.DB.prepare(`SELECT g.area_district AS d, COUNT(*) AS families,
      SUM((SELECT COUNT(*) FROM family_members m WHERE m.group_id = g.id)) AS people
    FROM family_groups g GROUP BY g.area_district`).all().then((r) => r.results);
  const districts = fams.filter((f) => f.d).map((f) => f.d);
  const places = districts.length ? await env.DB.prepare(`SELECT outcode, lat, lng, town, area FROM postcode_districts WHERE outcode IN (${districts.map(() => '?').join(',')})`)
    .bind(...districts).all().then((r) => Object.fromEntries(r.results.map((p) => [p.outcode, p]))) : {};
  const producers = await env.DB.prepare(`SELECT p.district, d.lat, d.lng, d.area FROM producers p
      JOIN postcode_districts d ON d.outcode = p.district WHERE p.status = 'approved'`).all().then((r) => r.results);
  const rows = fams.filter((f) => f.d).map((f) => {
    const here = places[f.d] || {};
    const near = here.lat == null ? 0 : producers.filter((p) => milesBetween(here, p) <= LOCAL_MILES).length;
    return { d: f.d, town: here.town || '', area: here.area || '', families: f.families, people: f.people || 0, producers: near };
  }).sort((a, b) => b.families - a.families || a.d.localeCompare(b.d));
  const unset = fams.find((f) => !f.d);
  // Council areas: families by their district's area, producers by theirs.
  const byArea = new Map();
  for (const r of rows) {
    const k = r.area || 'Unknown';
    const a = byArea.get(k) || { name: k, families: 0, producers: 0 };
    a.families += r.families;
    byArea.set(k, a);
  }
  for (const p of producers) {
    const k = p.area || 'Unknown';
    const a = byArea.get(k) || { name: k, families: 0, producers: 0 };
    a.producers += 1;
    byArea.set(k, a);
  }
  const areas = [...byArea.values()].sort((a, b) => b.families - a.families || b.producers - a.producers || a.name.localeCompare(b.name));
  return { rows, areas, unset: unset ? { families: unset.families, people: unset.people || 0 } : null };
}

export async function familyAreas(request, env, user) {
  const { rows, areas, unset } = await areaData(env);
  const shade = (n) => (n >= 5 ? 'a4' : n >= 3 ? 'a3' : n >= 2 ? 'a2' : 'a1');
  const maxBar = Math.max(1, ...areas.map((a) => Math.max(a.families, a.producers)));
  const gaps = rows.filter((r) => r.producers === 0);
  const pct = (n) => `w${Math.round((n / maxBar) * 20) * 5}`;
  return adminPage(env, user, {
    title: 'Families by area', section: 'families',
    body: html`<h1>Families</h1>
      ${tabs('areas')}
      <p class="sub">Where families are, from each family's area (first half of the postcode). Producers are approved ones only, so you can see where families are waiting for local deals.</p>
      <section class="panel" aria-labelledby="tiles-h">
        <h2 id="tiles-h">Families and producers by postcode district</h2>
        <p class="note">Darker means more families. Each tile shows families / producers within ${LOCAL_MILES} miles.</p>
        ${rows.length || unset ? html`<ul class="areatiles">
          ${rows.map((r) => html`<li class="${shade(r.families)}"><a href="/admin/families?area=${r.d}"><b>${r.d}</b><span>${r.town}</span><span class="fp">${r.families} / ${r.producers}<span class="sr-only"> (families / producers within ${LOCAL_MILES} miles)</span></span></a></li>`)}
          ${unset ? html`<li class="a0"><a href="/admin/families?area=none"><b>Not set</b><span>no area yet</span><span class="fp">${unset.families} / –</span></a></li>` : ''}
        </ul>` : html`<p>No families yet.</p>`}
      </section>
      <div class="areagrid">
        <section class="panel" aria-labelledby="ca-h">
          <h2 id="ca-h">By council area</h2>
          <p class="note"><span class="key kf" aria-hidden="true"></span> families · <span class="key kp" aria-hidden="true"></span> producers</p>
          ${areas.length ? html`<ul class="areabars">${areas.map((a) => html`<li>
            <b>${a.name}</b>
            <span class="bar"><span class="track"><span class="bf ${pct(a.families)}"></span></span>${a.families} ${a.families === 1 ? 'family' : 'families'}</span>
            <span class="bar"><span class="track"><span class="bp ${pct(a.producers)}"></span></span>${a.producers} ${a.producers === 1 ? 'producer' : 'producers'}</span>
          </li>`)}</ul>` : html`<p>Nothing yet.</p>`}
        </section>
        <section class="panel gaps" aria-labelledby="gap-h">
          <h2 id="gap-h">Families waiting for producers</h2>
          <p class="note">Districts with families but no approved producer within ${LOCAL_MILES} miles. Good places to start outreach.</p>
          ${gaps.length ? html`<table class="stats"><thead><tr><th scope="col">District</th><th scope="col">Families</th><th scope="col">People</th><th scope="col"><span class="sr-only">Outreach</span></th></tr></thead>
            <tbody>${gaps.map((g) => html`<tr><td><b>${g.d}</b> ${g.town}</td><td>${g.families}</td><td>${g.people}</td><td><a href="/admin/outreach">Outreach</a></td></tr>`)}</tbody></table>`
            : html`<p>Every district with families has a producer within ${LOCAL_MILES} miles.</p>`}
        </section>
      </div>
      <section class="panel" aria-labelledby="all-h">
        <h2 id="all-h">All districts</h2>
        <p><a class="btn btn-ghost btn-sm" href="/admin/families/areas.csv" download>Download CSV</a></p>
        <div class="tablebox"><table class="stats">
          <thead><tr><th scope="col">District</th><th scope="col">Town</th><th scope="col">Council area</th><th scope="col">Families</th><th scope="col">People</th><th scope="col">Producers within ${LOCAL_MILES} miles</th></tr></thead>
          <tbody>${rows.map((r) => html`<tr><td><a href="/admin/families?area=${r.d}"><b>${r.d}</b></a></td><td>${r.town}</td><td>${r.area}</td><td>${r.families}</td><td>${r.people}</td><td>${r.producers}</td></tr>`)}
          ${unset ? html`<tr><td><a href="/admin/families?area=none">Not set</a></td><td></td><td></td><td>${unset.families}</td><td>${unset.people}</td><td></td></tr>` : ''}</tbody>
        </table></div>
        <p class="note">Click a district to see its families in the list.</p>
      </section>`,
  });
}

export async function familyAreasCsv(env) {
  const { rows, unset } = await areaData(env);
  const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [['district', 'town', 'council_area', 'families', 'people', `producers_within_${LOCAL_MILES}_miles`],
    ...rows.map((r) => [r.d, r.town, r.area, r.families, r.people, r.producers]),
    ...(unset ? [['not set', '', '', unset.families, unset.people, '']] : [])];
  return new Response(lines.map((l) => l.map(cell).join(',')).join('\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="families-by-area.csv"', 'Cache-Control': 'no-store' },
  });
}

// ---------- one family ----------
const familyRow = (env, id) => env.DB.prepare(`${FAMILY_ROWS} WHERE f.id = ?`).bind(id).first();
const adminsOf = (env, id) => env.DB.prepare(`SELECT m.display_name, u.email, u.id AS user_id, g.created_by
    FROM family_members m JOIN users u ON u.id = m.user_id JOIN family_groups g ON g.id = m.group_id
    WHERE m.group_id = ? AND m.role = 'admin' ORDER BY m.joined_at`).bind(id).all().then((r) => r.results);

const ACTIONS = { 'admin.family_viewed': 'opened this family', 'admin.family_emailed': 'emailed the admins', 'admin.family_paused': 'paused the family', 'admin.family_reinstated': 'reinstated the family' };

export async function familyDetail(request, env, user, id, url, { errors = [], values = {}, status = 200 } = {}) {
  const f = await familyRow(env, id);
  if (!f) return null;
  if (request.method === 'GET') await audit(env, user.id, 'admin.family_viewed', id);
  const [admins, invites, place, activity, lastView] = await Promise.all([
    adminsOf(env, id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM family_invites WHERE group_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?').bind(id, now()).first(),
    f.area_district ? env.DB.prepare('SELECT town, area FROM postcode_districts WHERE outcode = ?').bind(f.area_district).first() : null,
    env.DB.prepare(`SELECT a.action, a.created_at, a.detail, u.display_name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.target = ? AND a.action LIKE 'admin.family_%' AND a.action != 'admin.family_viewed' ORDER BY a.id DESC LIMIT 12`).bind(id).all().then((r) => r.results),
    // The latest open before this one (this visit is already logged, so skip it on a GET).
    env.DB.prepare(`SELECT a.created_at, u.display_name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.target = ? AND a.action = 'admin.family_viewed' ORDER BY a.id DESC LIMIT 1 OFFSET ?`).bind(id, request.method === 'GET' ? 1 : 0).first(),
  ]);
  const err = (k) => errors.find((e) => e.field === k)?.msg;
  const flash = { emailed: 'Email sent to the admins.', paused: 'Family paused. The admins have been emailed.', reinstated: 'Family reinstated. The admins have been emailed.' }[url?.searchParams.get('done')];
  const bar = (n) => html`<span class="usebar" aria-hidden="true"><span class="w${Math.min(100, Math.round((n / 250) * 20) * 5)}"></span></span>`;
  const subject = (a) => { try { return JSON.parse(a.detail || '{}').subject; } catch { return ''; } };
  const owner = user.role === 'owner';
  return adminPage(env, user, {
    title: bookTitle(f.name), section: 'families', status, back: ['/admin/families', 'All families'],
    body: html`${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <h1>${bookTitle(f.name)} ${f.paused_at ? html`<span class="tag tag-red">Paused</span>` : f.last_active > now() - 30 * DAY ? html`<span class="tag tag-green">Active</span>` : ''}</h1>
      <p class="sub">Started ${fmtDate(f.created_at)} · last active ${ago(f.last_active).toLowerCase()} · area ${f.area_district ? `${f.area_district}${place?.town ? ` (${place.town})` : ''}` : 'not set'}</p>
      ${f.paused_at ? html`<p class="pecr pecr-no">Paused on ${fmtDate(f.paused_at)}: ${f.paused_reason}</p>` : ''}
      <div class="admingrid">
        <div>
          <section class="panel" aria-labelledby="ppl-h">
            <h2 id="ppl-h">People</h2>
            <ul class="stats peoplestats">
              <li class="stat"><span class="n">${f.people}</span><span class="l">in total</span></li>
              <li class="stat"><span class="n">${f.adults}</span><span class="l">adults</span></li>
              <li class="stat"><span class="n">${f.admins}</span><span class="l">of them admins</span></li>
              <li class="stat"><span class="n">${f.teens}</span><span class="l">teens (13–17)</span></li>
              <li class="stat"><span class="n">${f.kids}</span><span class="l">under 13</span></li>
            </ul>
            <p class="note">${invites.n ? `Plus ${invites.n} ${invites.n === 1 ? 'invitation' : 'invitations'} waiting. ` : ''}Children's and members' names aren't shown here.</p>
          </section>
          <section class="panel" aria-labelledby="use-h">
            <h2 id="use-h">Use</h2>
            <p><b>Recipes: ${f.recipes} of 250</b></p>${bar(f.recipes)}
            <p><b>Photos: ${f.photos} of 250</b> (recipe and home page photos)</p>${bar(f.photos)}
            <p class="note">Recipe contents, photos, shopping lists and favourites stay private.</p>
          </section>
          <section class="panel quiet" aria-labelledby="act-h">
            <h2 id="act-h">Staff activity on this family</h2>
            ${activity.length ? html`<ul class="plain">${activity.map((a) => html`<li>${fmtTime(a.created_at)} · ${a.display_name || a.email || 'Staff'} ${ACTIONS[a.action] || a.action}${subject(a) ? html`: “${subject(a)}”` : ''}</li>`)}</ul>` : html`<p>No emails, pauses or other actions yet.</p>`}
            <p class="note">${lastView ? `Last opened before now by ${lastView.display_name || lastView.email || 'staff'}, ${fmtTime(lastView.created_at)}. ` : ''}Every time staff open this page is in the audit log.</p>
          </section>
        </div>
        <div>
          <section class="panel" aria-labelledby="adm-h">
            <h2 id="adm-h">Admins</h2>
            <ul class="plain admins">${admins.map((a) => html`<li><b>${a.display_name}</b>${a.user_id === a.created_by ? ' · started the book' : ''}<br /><a href="mailto:${a.email}">${a.email}</a></li>`)}</ul>
            <h3>Email the admins</h3>
            <p class="note">Sent from hello@ to ${admins.length === 1 ? 'the admin' : `all ${admins.length} admins`}; replies come back to hello@, which also gets a copy. For service and safety messages only, never marketing.</p>
            ${errorBox(errors)}
            <form method="post" action="/admin/families/${id}/email" novalidate>
              ${input('subject', 'Subject', values.subject ?? 'About your Roots & Pantry family book', err('subject'), 120)}
              <div class="field${err('message') ? ' has-error' : ''}"><label for="message">Message</label>
                ${err('message') ? html`<p class="error" id="message-err">${err('message')}</p>` : ''}
                <textarea id="message" name="message" rows="6" maxlength="4000" ${err('message') ? raw('aria-invalid="true" aria-describedby="message-err"') : ''}>${values.message ?? `Hi ${admins.map((a) => a.display_name).join(' and ')},\n\n`}</textarea></div>
              <button class="btn btn-red" type="submit">Send to ${admins.length === 1 ? 'the admin' : `${admins.length} admins`}</button>
            </form>
          </section>
          <section class="panel quiet" aria-labelledby="mng-h">
            <h2 id="mng-h">If something's wrong</h2>
            ${f.paused_at
              ? html`<form method="post" action="/admin/families/${id}/reinstate"><p>Reinstating lets the family use their book again and emails the admins.</p><button class="btn btn-green" type="submit">Reinstate this family</button></form>`
              : html`<details class="pausebox" ${err('reason') ? raw('open') : ''}><summary class="btn btn-ghost">Pause this family…</summary><div>
                <p>Nobody in the family can use the book until you reinstate it. The admins get your reason by email. For abuse or a safety report.</p>
                <form method="post" action="/admin/families/${id}/pause" novalidate>
                  ${input('reason', 'Reason (sent to the admins)', values.reason, err('reason'), 300)}
                  <button class="btn btn-red" type="submit">Pause this family</button>
                </form></div></details>`}
            ${owner ? html`<details class="danger-zone" ${err('confirm_name') ? raw('open') : ''}><summary>Delete at the family's request…</summary>
              <p>Deletes the book, its recipes, photos and child accounts for everyone, straight away. It can't be undone. The admins are emailed. Families can also do this themselves from their Family page.</p>
              <form method="post" action="/admin/families/${id}/delete" novalidate>
                ${input('confirm_name', `Type the family name (${f.name}) to confirm`, '', err('confirm_name'), 60)}
                <button class="btn btn-red" type="submit">Delete this family</button>
              </form></details>` : ''}
          </section>
        </div>
      </div>`,
  });
}

const errorBox = (errors) => (errors.length ? html`<div class="errors" role="alert"><p><b>Please check the form</b></p><ul>${errors.map((e) => html`<li><a href="#${e.field}">${e.msg}</a></li>`)}</ul></div>` : '');
const input = (id, label, value, error, max) => html`<div class="field${error ? ' has-error' : ''}"><label for="${id}">${label}</label>
  ${error ? html`<p class="error" id="${id}-err">${error}</p>` : ''}
  <input id="${id}" name="${id}" value="${value || ''}" maxlength="${max}" autocomplete="off" ${error ? raw(`aria-invalid="true" aria-describedby="${id}-err"`) : ''} /></div>`;

async function mailAdmins(env, f, admins, subject, body) {
  for (const a of admins) await sendEmail(env, { to: a.email, subject, text: body, replyTo: env.OWNER_EMAIL });
}

export async function postFamilyEmail(request, env, user, id, form) {
  const f = await familyRow(env, id);
  if (!f) return null;
  const values = { subject: clean(form.get('subject'), 120), message: String(form.get('message') || '').trim().slice(0, 4000) };
  const errors = [];
  if (!values.subject) errors.push({ field: 'subject', msg: 'Enter a subject' });
  if (values.message.length < 10) errors.push({ field: 'message', msg: 'Write a message' });
  if (!errors.length && !(await rateLimit(env, `admin:famemail:${id}`, 10, DAY))) errors.push({ field: 'message', msg: "You've emailed this family a lot today. Try again tomorrow." });
  if (errors.length) return familyDetail(request, env, user, id, null, { errors, values, status: 400 });
  const admins = await adminsOf(env, id);
  const who = user.display_name || 'The Roots & Pantry team';
  const text = `${values.message}\n\n${who}, Roots & Pantry\n\nYou're getting this because you're an admin of ${bookTitle(f.name)}. Reply to this email to answer.`;
  await mailAdmins(env, f, admins, values.subject, text);
  if (env.OWNER_EMAIL) await sendEmail(env, { to: env.OWNER_EMAIL, subject: `Copy: ${values.subject} (${bookTitle(f.name)})`, text: `Sent by ${user.email} to ${admins.map((a) => a.email).join(', ')}:\n\n${text}` });
  await audit(env, user.id, 'admin.family_emailed', id, { subject: values.subject, to: admins.length });
  return back(`/admin/families/${id}?done=emailed`);
}

export async function postFamilyPause(request, env, user, id, form) {
  const f = await familyRow(env, id);
  if (!f) return null;
  const reason = clean(form.get('reason'), 300);
  if (!reason) return familyDetail(request, env, user, id, null, { errors: [{ field: 'reason', msg: 'Give a reason. It is sent to the admins.' }], status: 400 });
  await env.DB.prepare('UPDATE family_groups SET paused_at = ?, paused_reason = ? WHERE id = ?').bind(now(), reason, id).run();
  const admins = await adminsOf(env, id);
  await mailAdmins(env, f, admins, `${bookTitle(f.name)} is paused`,
    `We've paused ${bookTitle(f.name)} on Roots & Pantry, so nobody can use it for now.\n\nWhy: ${reason}\n\nNothing has been deleted. Reply to this email if you have questions or think this is a mistake.`);
  await audit(env, user.id, 'admin.family_paused', id, { reason });
  return back(`/admin/families/${id}?done=paused`);
}

export async function postFamilyReinstate(request, env, user, id) {
  const f = await familyRow(env, id);
  if (!f) return null;
  await env.DB.prepare('UPDATE family_groups SET paused_at = NULL, paused_reason = NULL WHERE id = ?').bind(id).run();
  const admins = await adminsOf(env, id);
  await mailAdmins(env, f, admins, `${bookTitle(f.name)} is open again`, `${bookTitle(f.name)} is open again on Roots & Pantry. Everyone in the family can use it as before.`);
  await audit(env, user.id, 'admin.family_reinstated', id);
  return back(`/admin/families/${id}?done=reinstated`);
}

export async function postFamilyDelete(request, env, user, id, form) {
  if (user.role !== 'owner') return null;
  const f = await familyRow(env, id);
  if (!f) return null;
  if (clean(form.get('confirm_name'), 60).toLowerCase() !== f.name.toLowerCase()) {
    return familyDetail(request, env, user, id, null, { errors: [{ field: 'confirm_name', msg: `Type ${f.name} exactly to confirm` }], status: 400 });
  }
  const admins = await adminsOf(env, id);
  await mailAdmins(env, f, admins, `${bookTitle(f.name)} has been deleted`,
    `As asked, we've deleted ${bookTitle(f.name)} from Roots & Pantry, with its recipes, photos and child accounts. Everyone's own Roots & Pantry sign-in still works.\n\nReply to this email if this wasn't what you wanted.`);
  await deleteGroup(env, user, id);
  return back('/admin/families?done=deleted');
}
