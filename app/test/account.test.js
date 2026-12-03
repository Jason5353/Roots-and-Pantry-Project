import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { warnInactive, deleteInactive } from '../src/account.js';

const BASE = 'https://test-app.example';
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
let ip = 0;
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.100.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(data).toString(),
}));
const outbox = (to) => env.DB.prepare('SELECT * FROM dev_outbox WHERE to_email = ? ORDER BY id DESC').bind(to).all().then((r) => r.results);
const userId = (email) => env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first().then((r) => r?.id);

async function signIn(email, next = '/producer') {
  await post('/signin', { email, 'cf-turnstile-response': 'dev-pass', next });
  const code = (await outbox(email)).find((m) => /code: \d{6}/.test(m.subject)).subject.match(/(\d{6})/)[1];
  return (await post('/signin/code', { email, code, next })).headers.get('Set-Cookie').split(';')[0];
}
async function startGroup(email, family = 'Hartley', name = 'Dave') {
  const cookie = await signIn(email);
  const r = await post('/family/new', { family_name: family, display_name: name, adult: 'yes' }, cookie);
  return { cookie, gid: r.headers.get('Location').match(/\/family\/g\/([^/?]+)/)[1] };
}
async function joinAs(adminCookie, gid, email, name, role = 'member') {
  await post(`/family/g/${gid}/invite`, { invite_name: name, invite_email: email, role }, adminCookie);
  const token = (await outbox(email))[0].body.match(/\/family\/join\/([A-Za-z0-9_-]+)/)[1];
  const cookie = await signIn(email, `/family/join/${token}`);
  const accept = (await get(`/family/join/${token}`, cookie)).headers.get('Location');
  await post(accept, { display_name: name, adult: 'yes' }, cookie);
  return cookie;
}
const addRecipe = (gid, by, title) => env.DB.prepare(
  "INSERT INTO recipes (id, group_id, title, category, ingredients, steps, source_name, added_by, added_by_name, created_at, updated_at) VALUES (?, ?, ?, 'Dinner', ?, ?, 'Hartley family recipe', ?, 'Dave', 1, 1)",
).bind(`r${Math.random().toString(36).slice(2, 12)}`, gid, title, JSON.stringify(['# For the sauce', '2 onions']), JSON.stringify(['Chop.', 'Cook.']), by).run();

describe('your account', () => {
  it('downloads your information and a family book', async () => {
    const { cookie, gid } = await startGroup('acc1@example.com');
    await addRecipe(gid, await userId('acc1@example.com'), 'Shepherd <pie>');
    const page = await (await get('/account', cookie)).text();
    expect(page).toContain('Download my information');
    expect(page).toContain(`/family/g/${gid}/download.html`);
    const mine = await get('/account/my-data.json', cookie);
    expect(mine.headers.get('Content-Disposition')).toContain('attachment');
    const data = await mine.json();
    expect(data.account.email).toBe('acc1@example.com');
    expect(data.recipes_you_added[0].title).toBe('Shepherd <pie>');
    const book = await get(`/family/g/${gid}/download.html`, cookie);
    const text = await book.text();
    expect(text).toContain('Shepherd &lt;pie&gt;');
    expect(text).toContain('<h4>For the sauce</h4>');
    expect(book.headers.get('Content-Security-Policy')).toContain('sandbox');
    const js = await (await get(`/family/g/${gid}/download.json`, cookie)).json();
    expect(js.recipes[0].ingredients).toEqual(['# For the sauce', '2 onions']);
    // Someone outside the family gets nothing.
    const other = await signIn('acc1-out@example.com');
    expect((await get(`/family/g/${gid}/download.json`, other)).status).toBe(404);
  });

  it('deletes your account, and the family when you were its only grown-up', async () => {
    const { cookie, gid } = await startGroup('acc2@example.com');
    expect((await post('/account/delete', {}, cookie)).status).toBe(400);
    const r = await post('/account/delete', { confirm: 'yes' }, cookie);
    expect(r.headers.get('Location')).toBe('/account/deleted');
    expect(r.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(await userId('acc2@example.com')).toBeUndefined();
    expect(await env.DB.prepare('SELECT 1 FROM family_groups WHERE id = ?').bind(gid).first()).toBeNull();
    expect((await outbox('acc2@example.com'))[0].subject).toBe('Your Roots & Pantry account has been deleted');
    expect((await get('/account', cookie)).status).toBe(303); // signed out
  });

  it('keeps the family and your recipes when other grown-ups remain', async () => {
    const { cookie, gid } = await startGroup('acc3@example.com');
    const nana = await joinAs(cookie, gid, 'acc3-nana@example.com', 'Nana');
    await addRecipe(gid, await userId('acc3-nana@example.com'), 'Nana stew');
    expect((await post('/account/delete', { confirm: 'yes' }, nana)).status).toBe(303);
    expect(await env.DB.prepare('SELECT added_by, added_by_name FROM recipes WHERE group_id = ?').bind(gid).first()).toEqual({ added_by: null, added_by_name: 'Dave' });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM family_members WHERE group_id = ?').bind(gid).first()).n).toBe(1);
  });

  it("won't delete the only admin while other grown-ups remain, or a producer", async () => {
    const { cookie, gid } = await startGroup('acc4@example.com');
    await joinAs(cookie, gid, 'acc4-b@example.com', 'Bea');
    const page = await (await get('/account', cookie)).text();
    expect(page).toContain("you're the only admin");
    expect(page).not.toContain('Delete my account</button>');
    await post('/account/delete', { confirm: 'yes' }, cookie);
    expect(await userId('acc4@example.com')).toBeTruthy();

    const prod = await signIn('acc4-prod@example.com');
    const uid = await userId('acc4-prod@example.com');
    await env.DB.prepare("INSERT INTO producers (id, user_id, business_name, contact_name, phone, postcode, county, description, status, terms_version, terms_accepted_at, created_at, updated_at) VALUES ('pacc4', ?, 'Acc Farm', 'Al', '0', 'TF1 1AA', 'Shropshire', 'x', 'pending', 'v', 1, 1, 1)").bind(uid).run();
    expect(await (await get('/account', prod)).text()).toContain('You have a producer listing');
    await post('/account/delete', { confirm: 'yes' }, prod);
    expect(await userId('acc4-prod@example.com')).toBeTruthy();
  });

  it('children have no account page', async () => {
    const { cookie, gid } = await startGroup('acc5@example.com');
    await post(`/family/g/${gid}/children`, { kid_name: 'Lily', age_band: 'under13', picture: 'fox', kid_pin: '2580', kid_ok: 'yes' }, cookie);
    const child = await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ? AND display_name = 'Lily'").bind(gid).first();
    const key = (await (await get(`/family/g/${gid}/people`, cookie)).text()).match(/\/kids\/([A-Za-z0-9_-]{20,40})/)[1];
    const kc = (await post(`/kids/${key}/${child.user_id}`, { pin: '2580' })).headers.get('Set-Cookie').split(';')[0];
    expect((await get('/account', kc)).status).toBe(404);
    expect((await get(`/family/g/${gid}/download.json`, kc)).status).toBe(404);
  });
});

describe('accounts unused for 2 years', () => {
  const YEARS2 = 731 * 86400;
  it('warns 30 days before, sign-in keeps the account, otherwise it goes and another grown-up becomes admin', async () => {
    const { cookie, gid } = await startGroup('old1@example.com');
    await joinAs(cookie, gid, 'old1-b@example.com', 'Bea');
    const old = await userId('old1@example.com');
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(t - YEARS2, old).run();
    await warnInactive(env, t);
    expect((await outbox('old1@example.com'))[0].subject).toMatch(/will be deleted on/);
    expect((await outbox('old1-b@example.com')).some((m) => /will be deleted/.test(m.subject))).toBe(false);
    // Not yet: the warning was just sent.
    await deleteInactive(env, t);
    expect(await userId('old1@example.com')).toBe(old);
    // 31 days later with no sign-in: gone, and Bea is now the admin.
    await deleteInactive(env, t + 31 * 86400);
    expect(await userId('old1@example.com')).toBeUndefined();
    const bea = await env.DB.prepare('SELECT m.role FROM family_members m JOIN users u ON u.id = m.user_id WHERE u.email = ?').bind('old1-b@example.com').first();
    expect(bea.role).toBe('admin');
  });

  it('signing in after the warning cancels it', async () => {
    await signIn('old2@example.com');
    const id = await userId('old2@example.com');
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(t - YEARS2, id).run();
    await warnInactive(env, t);
    await signIn('old2@example.com');
    expect((await env.DB.prepare('SELECT inactive_warned_at FROM users WHERE id = ?').bind(id).first()).inactive_warned_at).toBeNull();
    await deleteInactive(env, t + 31 * 86400);
    expect(await userId('old2@example.com')).toBe(id);
  });

  it("tells the child's grown-up, then removes an unused child account", async () => {
    const { cookie, gid } = await startGroup('old3@example.com');
    await post(`/family/g/${gid}/children`, { kid_name: 'Sam', age_band: '13-15', picture: 'owl', kid_pin: '2580', kid_ok: 'yes' }, cookie);
    const child = (await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ? AND display_name = 'Sam'").bind(gid).first()).user_id;
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare('UPDATE users SET last_login_at = ?, created_at = ? WHERE id = ?').bind(t - YEARS2, t - YEARS2, child).run();
    await warnInactive(env, t);
    expect((await outbox('old3@example.com'))[0].subject).toMatch(/^Sam's Roots & Pantry account will be removed/);
    await deleteInactive(env, t + 31 * 86400);
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(child).first()).toBeNull();
    expect(await env.DB.prepare('SELECT 1 FROM family_groups WHERE id = ?').bind(gid).first()).toBeTruthy();
  });
});
