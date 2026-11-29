// Child accounts: added by a grown-up in the family, no email. Children sign in on a family device
// with the family's child sign-in link, by tapping their picture and typing a 4-digit PIN.
// Age bands only (no dates of birth): under 13s see no deals; under 18s never see alcohol deals.
import { html, raw, now, randomId, hmac, safeEqual, clean } from './util.js';
import { page, errorList, field } from './layout.js';
import { rateLimit, audit, sendEmail } from './services.js';
import { startSession } from './auth.js';
import { todayUK } from './producer.js';

export const PICTURES = {
  fox: ['🦊', 'Fox'], cat: ['🐱', 'Cat'], dog: ['🐶', 'Dog'], panda: ['🐼', 'Panda'], frog: ['🐸', 'Frog'], unicorn: ['🦄', 'Unicorn'],
  lion: ['🦁', 'Lion'], rabbit: ['🐰', 'Rabbit'], owl: ['🦉', 'Owl'], dino: ['🦕', 'Dinosaur'], octopus: ['🐙', 'Octopus'], bee: ['🐝', 'Bee'],
};
export const BANDS = { under13: 'Under 13', '13-15': '13 to 15', '16-17': '16 or 17' };
const NEXT_BAND = { under13: '13-15', '13-15': '16-17' };
const MAX_CHILDREN = 10;
const PIN_TRIES = 5;
const LOCK_MINUTES = 15;

export const isChild = (me) => Boolean(me?.age_band && me.age_band !== 'adult');
export const isUnder13 = (me) => me?.age_band === 'under13';
export const pictureOf = (key) => PICTURES[key]?.[0] || '🙂';
const pinHash = (env, userId, pin) => hmac(env.CODE_PEPPER, `pin:${userId}:${pin}`);
const back = (path) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } });
const fmtDate = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${d}T12:00:00Z`));

export const childrenOf = (env, groupId) => env.DB.prepare(
  `SELECT m.user_id, m.display_name, m.age_band, m.band_moves_on, m.picture, m.parent_id, m.pin_locked_until,
     (SELECT p.display_name FROM family_members p WHERE p.group_id = m.group_id AND p.user_id = m.parent_id) AS parent_name
   FROM family_members m WHERE m.group_id = ? AND m.age_band != 'adult' ORDER BY m.display_name COLLATE NOCASE`,
).bind(groupId).all().then((r) => r.results);

async function kidsKey(env, groupId) {
  const g = await env.DB.prepare('SELECT kids_key FROM family_groups WHERE id = ?').bind(groupId).first();
  if (g?.kids_key) return g.kids_key;
  const key = randomId(18);
  await env.DB.prepare('UPDATE family_groups SET kids_key = ? WHERE id = ? AND kids_key IS NULL').bind(key, groupId).run();
  return (await env.DB.prepare('SELECT kids_key FROM family_groups WHERE id = ?').bind(groupId).first()).kids_key;
}

// ---------- the Children section on the Family page (grown-ups only) ----------

function pictureChoice(name, value, idPrefix) {
  return html`<fieldset class="field pictures">
    <legend>Their picture</legend>
    <p class="hint">They tap this to sign in, so pick one they'll remember.</p>
    <div class="picgrid">${Object.entries(PICTURES).map(([k, [emoji, label]]) => html`<div class="pic">
      <input type="radio" id="${idPrefix}-${k}" name="${name}" value="${k}" ${k === value ? raw('checked') : ''} />
      <label for="${idPrefix}-${k}"><span aria-hidden="true">${emoji}</span><span class="sr-only">${label}</span></label>
    </div>`)}</div>
  </fieldset>`;
}

function bandChoice(id, value) {
  return html`<div class="field">
    <label for="${id}">Age</label>
    <select id="${id}" name="age_band">${Object.entries(BANDS).map(([k, label]) => html`<option value="${k}" ${k === value ? raw('selected') : ''}>${label}</option>`)}</select>
  </div>`;
}

function movesOnField(id, value, err) {
  return html`<div class="field${err ? ' has-error' : ''}">
    <label for="${id}">Move up to the next age group on <span class="opt">(optional)</span></label>
    <p class="hint" id="${id}-hint">For example their next birthday that changes their age group. We don't keep dates of birth.</p>
    ${err ? html`<p class="error" id="${id}-err">${err}</p>` : ''}
    <input type="date" id="${id}" name="band_moves_on" value="${value || ''}" aria-describedby="${id}-hint${err ? ` ${id}-err` : ''}" />
  </div>`;
}

export async function childrenSection(request, env, user, me, groupId, { values = {}, errors = [] } = {}) {
  const base = `/family/g/${groupId}`;
  const [children, key] = await Promise.all([childrenOf(env, groupId), kidsKey(env, groupId)]);
  const admin = me.role === 'admin';
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const link = `${new URL(request.url).origin}/kids/${key}`;
  const today = todayUK();
  return html`<section class="panel" aria-labelledby="kids-h">
    <h2 id="kids-h">Children</h2>
    <p>Children don't need an email address. They sign in on a family phone or tablet by tapping their picture and typing a 4-digit PIN. They can add recipes, edit their own, and use the shopping list. They can't delete anything or invite people. Under 13s don't see any deals, and nobody under 18 sees alcohol deals.</p>
    ${children.length ? html`<ul class="rows">${children.map((c) => {
      const canManage = admin || c.parent_id === user.id;
      return html`<li>
        <p class="row-title"><span class="kidpic" aria-hidden="true">${pictureOf(c.picture)}</span> <b>${c.display_name}</b> <span class="tag">${BANDS[c.age_band]}</span></p>
        <p class="row-meta">${c.parent_name ? `Added by ${c.parent_name}` : ''}${c.band_moves_on ? ` · moves up on ${fmtDate(c.band_moves_on)}` : ''}${c.pin_locked_until > now() ? ' · locked after wrong PINs, try again later or set a new PIN' : ''}</p>
        ${c.age_band === '16-17' && c.band_moves_on && c.band_moves_on <= today ? html`<p class="note">${c.display_name} may be 18 now. Invite them by email to give them their own grown-up account, then remove this child account.</p>` : ''}
        ${canManage ? html`<details class="deal-actions"><summary>Change ${c.display_name}<span class="sr-only">'s child account</span></summary>
          <form method="post" action="${base}/children/${c.user_id}" novalidate>
            ${field({ id: `name-${c.user_id}`, label: 'Name', value: c.display_name, max: 30, autocomplete: 'off' })}
            ${bandChoice(`band-${c.user_id}`, c.age_band)}
            ${movesOnField(`moves-${c.user_id}`, c.band_moves_on)}
            ${pictureChoice('picture', c.picture, `pic-${c.user_id}`)}
            ${field({ id: `pin-${c.user_id}`, label: 'New PIN', required: false, hint: 'Leave empty to keep their PIN.', inputmode: 'numeric', max: 4, autocomplete: 'off' })}
            <button class="btn btn-ghost btn-sm" type="submit">Save changes<span class="sr-only"> for ${c.display_name}</span></button>
          </form>
          <form method="post" action="${base}/children/${c.user_id}/remove">
            <button class="btn btn-ghost btn-sm btn-del" type="submit">Remove ${c.display_name}'s account</button>
          </form>
        </details>` : ''}
      </li>`;
    })}</ul>
    <div class="kidslink">
      <p><b>Child sign-in link.</b> Open it on your child's phone or tablet and add it to the home screen. They'll pick their picture and type their PIN.</p>
      <p class="linkbox"><a href="${link}">${link}</a></p>
      ${admin ? html`<form method="post" action="${base}/kids-link"><button class="btn btn-ghost btn-sm" type="submit">Make a new link (the old one stops working)</button></form>` : ''}
    </div>` : ''}
    ${children.length < MAX_CHILDREN ? html`<details class="addkid" ${errors.length ? raw('open') : ''}>
      <summary class="btn btn-ghost">+ Add a child</summary>
      ${errorList(errors)}
      <form method="post" action="${base}/children" novalidate>
        ${field({ id: 'kid_name', label: 'Their name', value: values.kid_name, max: 30, autocomplete: 'off', hint: 'How the family sees them, like Lily.', error: err('kid_name') })}
        ${bandChoice('kid_band', values.age_band || 'under13')}
        ${movesOnField('kid_moves', values.band_moves_on, err('kid_moves'))}
        ${err('picture') ? html`<p class="error" id="picture">${err('picture')}</p>` : ''}
        ${pictureChoice('picture', values.picture, 'newpic')}
        ${field({ id: 'kid_pin', label: 'A 4-digit PIN', inputmode: 'numeric', max: 4, autocomplete: 'off', hint: 'Easy for them to remember, hard for others to guess. Not 1234 or 0000.', error: err('kid_pin') })}
        <div class="check"><input type="checkbox" id="kid_ok" name="kid_ok" value="yes" ${values.kid_ok ? raw('checked') : ''} /><label for="kid_ok">I'm their parent or carer (or have their permission), and I agree to the children section of the <a href="${env.SITE_URL}/family-terms/#children">family terms</a>.</label></div>
        <p class="note">There's a <a href="${env.SITE_URL}/privacy-for-children/">children's version of our privacy notice</a> you can read with them.</p>
        ${err('kid_ok') ? html`<p class="error" id="kid_ok-err">${err('kid_ok')}</p>` : ''}
        <button class="btn btn-green" type="submit">Add child</button>
      </form>
    </details>` : html`<p class="note">A family can have up to ${MAX_CHILDREN} child accounts.</p>`}
  </section>`;
}

const badPin = (pin) => !/^\d{4}$/.test(pin) ? 'Enter 4 numbers' : ['0000', '1111', '1234', '4321', '2222', '9999', '1212'].includes(pin) ? 'Choose a PIN that is harder to guess' : '';

function readChild(form, { forNew }) {
  const name = clean(form.get(forNew ? 'kid_name' : 'name'), 30) || clean(form.get('name'), 30);
  const band = BANDS[form.get('age_band')] ? form.get('age_band') : 'under13';
  const moves = String(form.get('band_moves_on') || '').trim();
  const picture = PICTURES[form.get('picture')] ? form.get('picture') : '';
  return { kid_name: name, age_band: band, band_moves_on: moves, picture, kid_ok: form.get('kid_ok') === 'yes' };
}

export async function postAddChild(env, user, me, groupId, form, { rerender }) {
  if (me.age_band !== 'adult') return back(`/family/g/${groupId}/people`);
  const v = readChild(form, { forNew: true });
  const pin = String(form.get('kid_pin') || '').trim();
  const errors = [];
  if (!v.kid_name || !/\p{L}/u.test(v.kid_name)) errors.push({ field: 'kid_name', msg: 'Enter their name' });
  if (v.band_moves_on && (!/^\d{4}-\d{2}-\d{2}$/.test(v.band_moves_on) || v.band_moves_on <= todayUK())) errors.push({ field: 'kid_moves', msg: 'Choose a date in the future, or leave it empty' });
  if (!v.picture) errors.push({ field: 'picture', msg: 'Choose a picture for them' });
  if (badPin(pin)) errors.push({ field: 'kid_pin', msg: badPin(pin) });
  if (!v.kid_ok) errors.push({ field: 'kid_ok', msg: 'Tick to confirm you are their parent or carer' });
  const count = (await childrenOf(env, groupId)).length;
  if (count >= MAX_CHILDREN) errors.push({ field: 'kid_name', msg: `A family can have up to ${MAX_CHILDREN} child accounts` });
  if (errors.length) return rerender({ values: v, errors });
  const id = randomId();
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, email, role, display_name, created_at) VALUES (?, ?, 'child', ?, ?)").bind(id, `child-${id.toLowerCase()}@child.invalid`, v.kid_name, t),
    env.DB.prepare(`INSERT INTO family_members (group_id, user_id, display_name, role, adult_confirmed_at, joined_at, age_band, band_moves_on, parent_id, picture, pin_hash)
      VALUES (?, ?, ?, 'member', 0, ?, ?, ?, ?, ?, ?)`).bind(groupId, id, v.kid_name, t, v.age_band, v.band_moves_on || null, user.id, v.picture, await pinHash(env, id, pin)),
  ]);
  await audit(env, user.id, 'family.child_added', groupId, { child: id, band: v.age_band });
  return back(`/family/g/${groupId}/people?done=child`);
}

async function manageableChild(env, user, me, groupId, childId) {
  if (me.age_band !== 'adult') return null;
  const c = await env.DB.prepare("SELECT * FROM family_members WHERE group_id = ? AND user_id = ? AND age_band != 'adult'").bind(groupId, childId).first();
  if (!c || !(me.role === 'admin' || c.parent_id === user.id)) return null;
  return c;
}

export async function postUpdateChild(env, user, me, groupId, childId, form) {
  const c = await manageableChild(env, user, me, groupId, childId);
  if (!c) return back(`/family/g/${groupId}/people`);
  const v = readChild(form, { forNew: false });
  const pin = String(form.get(`pin-${childId}`) || form.get('pin') || '').trim();
  const name = clean(form.get(`name-${childId}`), 30) || c.display_name;
  const moves = /^\d{4}-\d{2}-\d{2}$/.test(v.band_moves_on) ? v.band_moves_on : null;
  const updates = [env.DB.prepare('UPDATE family_members SET display_name = ?, age_band = ?, band_moves_on = ?, picture = ? WHERE group_id = ? AND user_id = ?')
    .bind(name, v.age_band, moves, v.picture || c.picture, groupId, childId)];
  if (pin) {
    if (badPin(pin)) return back(`/family/g/${groupId}/people?done=badpin`);
    updates.push(env.DB.prepare('UPDATE family_members SET pin_hash = ?, pin_fails = 0, pin_locked_until = NULL WHERE group_id = ? AND user_id = ?').bind(await pinHash(env, childId, pin), groupId, childId));
    updates.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(childId)); // signed out everywhere with the old PIN
  }
  updates.push(env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(name, childId));
  await env.DB.batch(updates);
  await audit(env, user.id, 'family.child_changed', groupId, { child: childId });
  return back(`/family/g/${groupId}/people?done=childsaved`);
}

export async function postRemoveChild(env, user, me, groupId, childId) {
  const c = await manageableChild(env, user, me, groupId, childId);
  if (!c) return back(`/family/g/${groupId}/people`);
  await env.DB.prepare("DELETE FROM users WHERE id = ? AND role = 'child'").bind(childId).run(); // their membership, sessions and hearts go too; recipes stay
  await audit(env, user.id, 'family.child_removed', groupId, { child: childId });
  return back(`/family/g/${groupId}/people?done=childremoved`);
}

export async function postNewKidsLink(env, user, me, groupId) {
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  await env.DB.prepare('UPDATE family_groups SET kids_key = ? WHERE id = ?').bind(randomId(18), groupId).run();
  await audit(env, user.id, 'family.kids_link_reset', groupId);
  return back(`/family/g/${groupId}/people?done=kidslink#kids-h`);
}

// Children's accounts belong to one family: remove them when the family is deleted.
export const deleteGroupChildren = (env, groupId) => env.DB.prepare(
  "DELETE FROM users WHERE role = 'child' AND id IN (SELECT user_id FROM family_members WHERE group_id = ?)",
).bind(groupId).run();

// Daily: move children up an age group on the date a parent chose. 16-17 stays until a grown-up
// replaces the child account with an email invitation (the Family page says so).
export async function moveUpBands(env, today = todayUK()) {
  const r = await env.DB.batch(Object.entries(NEXT_BAND).map(([from, to]) => env.DB.prepare(
    'UPDATE family_members SET age_band = ?, band_moves_on = NULL WHERE age_band = ? AND band_moves_on IS NOT NULL AND band_moves_on <= ?',
  ).bind(to, from, today)));
  return r.reduce((n, x) => n + (x.meta?.changes || 0), 0);
}

// ---------- child sign-in: /kids/<key> ----------

async function groupByKey(env, key) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(key)) return null;
  return env.DB.prepare('SELECT id, name FROM family_groups WHERE kids_key = ?').bind(key).first();
}

function kidsPage(env, title, body, status = 200) {
  return page(env, { title, status, bodyClass: 'kidsbody', head: raw('<link rel="stylesheet" href="/family.css" />'), body: html`<div class="kids">${body}</div>` });
}

export async function kidsPicker(request, env, user, key) {
  const g = await groupByKey(env, key);
  if (!g) return kidsPage(env, 'Link not working', html`<h1>This sign-in link doesn't work</h1><p>It may have been replaced by a newer one. Ask a grown-up in your family for the new link.</p>`, 404);
  const children = await childrenOf(env, g.id);
  return kidsPage(env, `${g.name} Family Recipes`, html`
    <p class="kidsfam">${g.name} Family <span>Recipes</span></p>
    <h1>Who's cooking?</h1>
    ${children.length ? html`<ul class="kidpick">${children.map((c) => html`<li><a href="/kids/${key}/${c.user_id}"><span class="big" aria-hidden="true">${pictureOf(c.picture)}</span>${c.display_name}</a></li>`)}</ul>`
      : html`<p>No child accounts yet. A grown-up can add them on the Family page.</p>`}
    <p class="note">Not a child? <a href="/signin">Sign in with your email</a>. · <a href="${env.SITE_URL}/privacy-for-children/">How we look after your information</a></p>`);
}

export async function kidsPin(request, env, user, key, childId, { error = '', status = 200 } = {}) {
  const g = await groupByKey(env, key);
  if (!g) return kidsPicker(request, env, user, key);
  const c = await env.DB.prepare("SELECT user_id, display_name, picture FROM family_members WHERE group_id = ? AND user_id = ? AND age_band != 'adult'").bind(g.id, childId).first();
  if (!c) return back(`/kids/${key}`);
  return kidsPage(env, `Hello ${c.display_name}`, html`
    <p class="big" aria-hidden="true">${pictureOf(c.picture)}</p>
    <h1>Hello ${c.display_name}</h1>
    <form method="post" action="/kids/${key}/${c.user_id}" novalidate class="pinform">
      <div class="field${error ? ' has-error' : ''}">
        <label for="pin">Type your PIN</label>
        ${error ? html`<p class="error" id="pin-err" role="alert">${error}</p>` : ''}
        <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" autofocus ${error ? raw('aria-invalid="true" aria-describedby="pin-err"') : ''} />
      </div>
      <button class="btn btn-red" type="submit">Let's cook</button>
    </form>
    <p><a href="/kids/${key}">That's not me</a></p>`, status);
}

export async function postKidsPin(request, env, user, key, childId, form) {
  const g = await groupByKey(env, key);
  if (!g) return kidsPicker(request, env, user, key);
  const c = await env.DB.prepare("SELECT * FROM family_members WHERE group_id = ? AND user_id = ? AND age_band != 'adult'").bind(g.id, childId).first();
  if (!c) return back(`/kids/${key}`);
  const t = now();
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!(await rateLimit(env, `kids:ip:${ip}`, 30, 3600))) return kidsPin(request, env, user, key, childId, { error: 'Too many tries. Ask a grown-up to help.', status: 429 });
  if (c.pin_locked_until && c.pin_locked_until > t) return kidsPin(request, env, user, key, childId, { error: `Too many wrong PINs. Wait ${LOCK_MINUTES} minutes, or ask a grown-up to set a new PIN.`, status: 429 });
  const pin = String(form.get('pin') || '').replace(/\D/g, '').slice(0, 4);
  if (pin.length === 4 && safeEqual(c.pin_hash || '', await pinHash(env, childId, pin))) {
    await env.DB.prepare('UPDATE family_members SET pin_fails = 0, pin_locked_until = NULL WHERE group_id = ? AND user_id = ?').bind(g.id, childId).run();
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(t, childId).run();
    await audit(env, childId, 'signin.child', g.id);
    return startSession(env, childId, c.welcomed_at ? `/family/g/${g.id}` : `/family/g/${g.id}/welcome`);
  }
  const fails = (c.pin_fails || 0) + 1;
  const lock = fails >= PIN_TRIES;
  await env.DB.prepare('UPDATE family_members SET pin_fails = ?, pin_locked_until = ? WHERE group_id = ? AND user_id = ?')
    .bind(lock ? 0 : fails, lock ? t + LOCK_MINUTES * 60 : null, g.id, childId).run();
  return kidsPin(request, env, user, key, childId, {
    error: lock ? `Too many wrong PINs. Wait ${LOCK_MINUTES} minutes, or ask a grown-up to set a new PIN.` : `That's not the right PIN. ${PIN_TRIES - fails} ${PIN_TRIES - fails === 1 ? 'try' : 'tries'} left.`,
    status: lock ? 429 : 400,
  });
}

// ---------- the one-time safety note after a child's first sign-in ----------

export function welcomeBody(env, me, base) {
  const under13 = isUnder13(me);
  return html`<div class="wrap pagehead kidwelcome">
    <p class="big" aria-hidden="true">${pictureOf(me.picture)}</p>
    <h1>Hello ${me.display_name}, welcome in</h1>
    <p class="sub">This is your family's recipe book. A few things to know:</p>
    <ul class="safelist">
      <li><span class="ic" aria-hidden="true">👪</span><span>Only your family can see what you add.</span></li>
      <li><span class="ic" aria-hidden="true">🔒</span><span>Keep your PIN secret, even from friends.</span></li>
      <li><span class="ic" aria-hidden="true">📷</span><span>${under13 ? 'Ask a grown-up if you want a photo on a recipe.' : "Don't add photos of people's faces, your school or your home."}</span></li>
      <li><span class="ic" aria-hidden="true">💛</span><span>If anything upsets or worries you, tell a grown-up. The <b>Tell a grown-up</b> button is always on the Family tab.</span></li>
    </ul>
    <form method="post" action="${base}/welcome"><button class="btn btn-red" type="submit">Got it, let's cook</button></form>
    <p class="note"><a href="${env.SITE_URL}/privacy-for-children/">How we look after your information</a></p>
  </div>`;
}

export async function postWelcome(env, user, me, groupId) {
  if (isChild(me)) await env.DB.prepare('UPDATE family_members SET welcomed_at = ? WHERE group_id = ? AND user_id = ? AND welcomed_at IS NULL').bind(now(), groupId, user.id).run();
  return back(`/family/g/${groupId}`);
}

// ---------- "Tell a grown-up" on the child's Family page ----------
// Emails the parent or carer who added the child (or the family admins if they've left).
// The child's words are only in the email: never stored.

const TELL_MAX = 500;
const TELL_PER_DAY = 5;

export function tellBox(base, flash) {
  return html`<section class="panel tellbox" aria-labelledby="tell-h">
    <h2 id="tell-h"><span aria-hidden="true">💛</span> Something wrong?</h2>
    ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
    <p>If something here upsets or worries you, tell a grown-up you trust. You won't be in trouble.</p>
    <form method="post" action="${base}/tell" novalidate>
      <div class="field">
        <label for="tell-msg">What's wrong? (you don't have to write anything)</label>
        <textarea id="tell-msg" name="message" rows="3" maxlength="${TELL_MAX}"></textarea>
      </div>
      <button class="btn btn-red" type="submit">Tell a grown-up</button>
    </form>
  </section>`;
}

export async function postTellGrownup(request, env, user, me, groupId, form) {
  const base = `/family/g/${groupId}/people`;
  if (!isChild(me)) return back(base);
  const message = clean(form.get("message"), TELL_MAX);
  if (!(await rateLimit(env, `tell:${user.id}`, TELL_PER_DAY, 86400))) return back(`${base}?done=toldmany#tell-h`);
  let to = await env.DB.prepare("SELECT u.email, m.display_name FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.user_id = ? AND m.age_band = 'adult'")
    .bind(groupId, me.parent_id || '').all().then((r) => r.results);
  if (!to.length) {
    to = await env.DB.prepare("SELECT u.email, m.display_name FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.role = 'admin' AND m.age_band = 'adult'")
      .bind(groupId).all().then((r) => r.results);
  }
  const link = `${env.APP_URL}/family/g/${groupId}/people`;
  const text = [
    `${me.display_name} pressed "Tell a grown-up" in ${me.name} Family Recipes.`,
    '',
    message ? `What they wrote:\n${message}` : "They didn't write anything.",
    '',
    'Please talk to them as soon as you can.',
    '',
    'If something in your family recipe book needs removing, you can delete it from the recipe page, or change or remove their account on the Family page:',
    link,
    '',
    `If you need help from us, or want to report something to us, email ${env.NOTIFY_EMAIL}.`,
  ].join('\n');
  await Promise.all(to.map((p) => sendEmail(env, { to: p.email, subject: `${me.display_name} wants to talk to you`, text })));
  await audit(env, user.id, 'child.tell_grownup', groupId);
  return back(`${base}?done=told#tell-h`);
}
