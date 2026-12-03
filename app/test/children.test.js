import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { moveUpBands } from '../src/children.js';

const BASE = 'https://test-app.example';
let ip = 0;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.105.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(data).toString(),
}));
const postMultipart = (path, fields, cookie) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return exports.default.fetch(new Request(BASE + path, { method: 'POST', redirect: 'manual', headers: { Origin: BASE, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie }, body: fd }));
};
const outbox = (to) => env.DB.prepare('SELECT * FROM dev_outbox WHERE to_email = ? ORDER BY id DESC').bind(to).all().then((r) => r.results);
async function signIn(email, next = '/producer') {
  await post('/signin', { email, 'cf-turnstile-response': 'dev-pass', next });
  const code = (await outbox(email)).find((m) => /code: \d{6}/.test(m.subject)).subject.match(/(\d{6})/)[1];
  return (await post('/signin/code', { email, code, next })).headers.get('Set-Cookie').split(';')[0];
}
async function startGroup(email, family = 'Hartley', name = 'Priya') {
  const cookie = await signIn(email);
  const r = await post('/family/new', { family_name: family, display_name: name, adult: 'yes' }, cookie);
  return { cookie, gid: r.headers.get('Location').match(/\/family\/g\/([^/?]+)/)[1] };
}
const kid = (extra = {}) => ({ kid_name: 'Lily', age_band: 'under13', picture: 'fox', kid_pin: '2580', kid_ok: 'yes', ...extra });
async function addChild(cookie, gid, extra = {}) {
  const r = await post(`/family/g/${gid}/children`, kid(extra), cookie);
  expect(r.headers.get('Location')).toBe(`/family/g/${gid}/people?done=child`);
  const row = await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ? AND display_name = ?").bind(gid, extra.kid_name || 'Lily').first();
  return row.user_id;
}
async function kidsLink(cookie, gid) {
  const t = await (await get(`/family/g/${gid}/people`, cookie)).text();
  return t.match(/\/kids\/([A-Za-z0-9_-]{20,40})/)[1];
}
async function childSignIn(key, childId, pin = '2580') {
  const r = await post(`/kids/${key}/${childId}`, { pin });
  return { r, cookie: r.headers.get('Set-Cookie')?.split(';')[0] };
}

describe('child accounts', () => {
  it('a parent adds a child, who signs in with their picture and PIN', async () => {
    const { cookie, gid } = await startGroup('kid1@example.com');
    let r = await post(`/family/g/${gid}/children`, kid({ kid_pin: '1234', picture: '', kid_ok: '' }), cookie);
    expect(r.status).toBe(400);
    const t = await r.text();
    expect(t).toContain('harder to guess');
    expect(t).toContain('Choose a picture');
    expect(t).toContain('parent or carer');
    const lily = await addChild(cookie, gid);
    const user = await env.DB.prepare('SELECT email, role FROM users WHERE id = ?').bind(lily).first();
    expect(user.role).toBe('child');
    expect(user.email).toMatch(/@child\.invalid$/);
    const page = await (await get(`/family/g/${gid}/people`, cookie)).text();
    expect(page).toContain('<span class="role child">Under 13</span>');
    expect(page).toContain('Child sign-in link');

    const key = await kidsLink(cookie, gid);
    const picker = await (await get(`/kids/${key}`)).text();
    expect(picker).toContain("Who's cooking?");
    expect(picker).toContain(`/kids/${key}/${lily}`);
    expect((await childSignIn(key, lily, '1111')).r.status).toBe(400);
    const { r: ok, cookie: kc } = await childSignIn(key, lily);
    expect(ok.headers.get('Location')).toBe(`/family/g/${gid}/welcome`);
    const home = await (await get(`/family/g/${gid}`, kc)).text();
    expect(home).toContain('Signed in as Lily');
    expect(home).not.toContain('Local deals');
    expect(home).not.toContain('Start another family');
  });

  it('locks a child out after 5 wrong PINs; a new PIN from a parent unlocks', async () => {
    const { cookie, gid } = await startGroup('kid2@example.com');
    const sam = await addChild(cookie, gid, { kid_name: 'Sam', age_band: '13-15', picture: 'owl' });
    const key = await kidsLink(cookie, gid);
    for (let i = 0; i < 4; i++) expect((await childSignIn(key, sam, '9876')).r.status).toBe(400);
    const fifth = await childSignIn(key, sam, '9876');
    expect(fifth.r.status).toBe(429);
    expect((await childSignIn(key, sam)).r.status).toBe(429); // even the right PIN, while locked
    await post(`/family/g/${gid}/children/${sam}`, { [`name-${sam}`]: 'Sam', age_band: '13-15', picture: 'owl', [`pin-${sam}`]: '3691' }, cookie);
    expect((await childSignIn(key, sam, '3691')).r.status).toBe(303);
  });

  it('children can add and edit their own recipes but not delete, invite, leave or start a family', async () => {
    const { cookie, gid } = await startGroup('kid3@example.com');
    const lily = await addChild(cookie, gid);
    const key = await kidsLink(cookie, gid);
    const { cookie: kc } = await childSignIn(key, lily);
    const loc = (await postMultipart(`/family/g/${gid}/add`, {
      mode: 'type', rows: '8', title: "Lily's pitta pizzas", category: 'Dinners', serves: '2', steps: 'Spread.\nBake.', action: 'save',
      amount_0: '2', unit_0: '', item_0: 'pittas', photo: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'x.jpg', { type: 'image/jpeg' }),
    }, kc)).headers.get('Location');
    const rid = loc.match(/\/r\/([^?]+)/)[1];
    expect((await env.DB.prepare('SELECT photo_key FROM recipes WHERE id = ?').bind(rid).first()).photo_key).toBeNull(); // no photos from under 13s
    const page = await (await get(`/family/g/${gid}/r/${rid}`, kc)).text();
    expect(page).toContain('/edit">Edit</a>');
    expect(page).not.toContain('Yes, delete it');
    await post(`/family/g/${gid}/r/${rid}/delete`, {}, kc);
    expect(await env.DB.prepare('SELECT 1 FROM recipes WHERE id = ?').bind(rid).first()).not.toBeNull();
    expect((await get(`/family/g/${gid}/add?mode=type`, kc)).status).toBe(200);
    expect(await (await get(`/family/g/${gid}/add?mode=type`, kc)).text()).not.toContain('name="photo"');

    await post(`/family/g/${gid}/invite`, { invite_name: 'X', invite_email: 'x-kid@example.com' }, kc);
    expect(await outbox('x-kid@example.com')).toHaveLength(0);
    await post(`/family/g/${gid}/leave`, {}, kc);
    expect(await env.DB.prepare('SELECT 1 FROM family_members WHERE user_id = ?').bind(lily).first()).not.toBeNull();
    expect((await get('/family/new', kc)).headers.get('Location')).toContain('/family');
    expect((await get('/producer', kc)).headers.get('Location')).toContain('/family');
    expect((await get(`/family/g/${gid}/deals`, kc)).status).toBe(404);
    const people = await (await get(`/family/g/${gid}/people`, kc)).text();
    expect(people).not.toContain('Add a child');
    expect(people).not.toContain('Leave this family');
  });

  it('removing a child or deleting the family removes the child account; recipes stay', async () => {
    const { cookie, gid } = await startGroup('kid4@example.com');
    const lily = await addChild(cookie, gid);
    const key = await kidsLink(cookie, gid);
    const { cookie: kc } = await childSignIn(key, lily);
    await post(`/family/g/${gid}/list/add`, { text: 'pittas' }, kc);
    await post(`/family/g/${gid}/children/${lily}/remove`, {}, cookie);
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(lily).first()).toBeNull();
    expect((await get(`/family/g/${gid}`, kc)).status).toBe(303); // signed out: session gone
    const tom = await addChild(cookie, gid, { kid_name: 'Tom', picture: 'frog' });
    await post(`/family/g/${gid}/delete`, { confirm: 'yes' }, cookie);
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(tom).first()).toBeNull();
  });

  it('old sign-in links stop working when an admin makes a new one', async () => {
    const { cookie, gid } = await startGroup('kid5@example.com');
    await addChild(cookie, gid);
    const old = await kidsLink(cookie, gid);
    await post(`/family/g/${gid}/kids-link`, {}, cookie);
    expect((await get(`/kids/${old}`)).status).toBe(404);
    expect((await get(`/kids/${await kidsLink(cookie, gid)}`)).status).toBe(200);
  });

  it('moves children up an age group on the chosen date', async () => {
    const { cookie, gid } = await startGroup('kid6@example.com');
    const lily = await addChild(cookie, gid, { band_moves_on: '2099-03-01' });
    expect(await moveUpBands(env, '2099-02-28')).toBe(0);
    await moveUpBands(env, '2099-03-01');
    expect(await env.DB.prepare('SELECT age_band, band_moves_on FROM family_members WHERE user_id = ?').bind(lily).first()).toEqual({ age_band: '13-15', band_moves_on: null });
  });
});

describe('deals by age', () => {
  it('teens see deals but never alcohol ones', async () => {
    const { cookie, gid } = await startGroup('kid7@example.com');
    await post(`/family/g/${gid}/area`, { area: 'TF1', miles: '15' }, cookie);
    const t = 1700000000;
    const today = new Date().toISOString().slice(0, 10), later = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    await env.DB.prepare("INSERT INTO users (id, email, role, created_at) VALUES ('u-ale-000000001', 'ale@example.com', 'producer', ?)").bind(t).run();
    await env.DB.prepare(`INSERT INTO producers (id, user_id, business_name, contact_name, phone, postcode, county, description, status, terms_version, terms_accepted_at, created_at, updated_at, slug, district, delivery_reach)
      VALUES ('p-ale-000000001', 'u-ale-000000001', 'Wrekin Ales', 'A', '0', 'TF1 1AA', 'Shropshire', 'Beer.', 'approved', 'v', ?, ?, ?, 'wrekin-ales', 'TF1', 'none')`).bind(t, t, t).run();
    for (const [id, title, alcohol] of [['d-ale-000000001', '10% off beer', 1], ['d-jam-000000001', '10% off jam', 0]]) {
      await env.DB.prepare(`INSERT INTO deals (id, producer_id, title, kind, percent, products, how, redemption, code, alcohol, starts_on, ends_on, status, created_at, updated_at)
        VALUES (?, 'p-ale-000000001', ?, 'percent', 10, 'beer, jam', 'both', 'code', 'X10', ?, ?, ?, 'active', 1, 1)`).bind(id, title, alcohol, today, later).run();
    }
    const sam = await addChild(cookie, gid, { kid_name: 'Sam', age_band: '13-15', picture: 'owl' });
    const key = await kidsLink(cookie, gid);
    const { cookie: kc } = await childSignIn(key, sam);
    const adult = await (await get(`/family/g/${gid}/deals`, cookie)).text();
    expect(adult).toContain('10% off beer');
    const teen = await (await get(`/family/g/${gid}/deals`, kc)).text();
    expect(teen).toContain('10% off jam');
    expect(teen).not.toContain('10% off beer');
  });

  it('shows the safety note once, after the first sign-in', async () => {
    const { cookie, gid } = await startGroup('kidwel@example.com');
    const lily = await addChild(cookie, gid, { age_band: 'under13' });
    const key = await kidsLink(cookie, gid);
    const { r, cookie: kc } = await childSignIn(key, lily);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}/welcome`);
    const t = await (await get(`/family/g/${gid}/welcome`, kc)).text();
    expect(t).toContain('welcome in');
    expect(t).toContain('Keep your PIN secret');
    expect(t).toContain('Ask a grown-up if you want a photo');
    const done = await post(`/family/g/${gid}/welcome`, {}, kc);
    expect(done.headers.get('Location')).toBe(`/family/g/${gid}`);
    expect((await childSignIn(key, lily)).r.headers.get('Location')).toBe(`/family/g/${gid}`);
    // grown-ups never see it
    expect((await get(`/family/g/${gid}/welcome`, cookie)).headers.get('Location')).toBe(`/family/g/${gid}`);
  });

  it('"Tell a grown-up" emails the parent who added the child, and stores nothing they wrote', async () => {
    const { cookie, gid } = await startGroup('kidtell@example.com', 'Tells', 'Mum');
    const sam = await addChild(cookie, gid, { kid_name: 'Sam', age_band: '13-15', picture: 'owl' });
    const key = await kidsLink(cookie, gid);
    const { cookie: kc } = await childSignIn(key, sam);
    const page = await (await get(`/family/g/${gid}/people`, kc)).text();
    expect(page).toContain('Something wrong?');
    expect(page).not.toContain('Report a problem');
    expect(await (await get(`/family/g/${gid}/people`, cookie)).text()).not.toContain('Something wrong?');

    const r = await post(`/family/g/${gid}/tell`, { message: 'A recipe made me sad' }, kc);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}/people?done=told#tell-h`);
    const mail = (await outbox('kidtell@example.com'))[0];
    expect(mail.subject).toBe('Sam wants to talk to you');
    expect(mail.body).toContain('A recipe made me sad');
    const logged = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'child.tell_grownup'").all();
    expect(JSON.stringify(logged.results)).not.toContain('sad');
    expect(await (await get(`/family/g/${gid}/people?done=told`, kc)).text()).toContain('go and find them now');

    // a grown-up pressing it sends nothing
    const before = (await outbox('kidtell@example.com')).length;
    await post(`/family/g/${gid}/tell`, { message: 'x' }, cookie);
    expect((await outbox('kidtell@example.com')).length).toBe(before);

    for (let i = 0; i < 4; i++) await post(`/family/g/${gid}/tell`, {}, kc);
    expect((await post(`/family/g/${gid}/tell`, {}, kc)).headers.get('Location')).toContain('done=toldmany');
  });
});
