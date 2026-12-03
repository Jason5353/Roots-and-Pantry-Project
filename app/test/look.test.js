import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';

const BASE = 'https://test-app.example';
let ip = 0;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.107.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(data).toString(),
}));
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


const postMultipart = (path, fd, cookie) => exports.default.fetch(new Request(BASE + path, { method: 'POST', redirect: 'manual', headers: { Origin: BASE, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie }, body: fd }));
// A 1x1 PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const photo = (name = 'Pizza night.png') => new File([PNG], name, { type: 'image/png' });

describe('making the family book their own', () => {
  it('admins add home page photos, which show on the home page to members only', async () => {
    const { cookie, gid } = await startGroup('look1@example.com');
    const fd = new FormData();
    fd.append('photos', photo('Pizza night.png'));
    fd.append('photos', photo('IMG 2034.png'));
    fd.append('photos', new File(['not a photo'], 'x.png', { type: 'image/png' }));
    const r = await postMultipart(`/family/g/${gid}/photos`, fd, cookie);
    expect(r.headers.get('Location')).toContain('done=photosome');
    const rows = (await env.DB.prepare('SELECT * FROM family_photos WHERE group_id = ?').bind(gid).all()).results;
    expect(rows.length).toBe(2);
    expect(rows.map((x) => x.caption).sort()).toEqual(['', 'Pizza night']);
    const home = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home).toContain(`/family/g/${gid}/photos/${rows[0].id}`);
    expect(home).not.toContain('More from our kitchen');
    const fd2 = new FormData(); fd2.append('photos', photo('Bbq.png'));
    await postMultipart(`/family/g/${gid}/photos`, fd2, cookie);
    const home3 = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home3).toContain('More from our kitchen');
    expect(home3).toContain('/family-strip.js');
    // 3 photos fit in the top collage, so nothing changes there yet.
    expect(home3).not.toContain('/family-collage.js');
    const fd3 = new FormData(); fd3.append('photos', photo('Picnic.png')); fd3.append('photos', photo('Cake.png'));
    await postMultipart(`/family/g/${gid}/photos`, fd3, cookie);
    const home5 = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home5).toContain('/family-collage.js');
    expect(home5).toContain('data-pool="[{&quot;src&quot;:&quot;/family/g/');
    expect((await get(`/family/g/${gid}/photos/${rows[0].id}`, cookie)).status).toBe(200);
    const other = await startGroup('look1b@example.com');
    expect((await get(`/family/g/${gid}/photos/${rows[0].id}`, other.cookie)).status).toBe(404);
    await post(`/family/g/${gid}/photos/${rows[0].id}`, { caption: 'Pancake day' }, cookie);
    expect((await env.DB.prepare('SELECT caption FROM family_photos WHERE id = ?').bind(rows[0].id).first()).caption).toBe('Pancake day');
    await post(`/family/g/${gid}/photos/${rows[0].id}/remove`, {}, cookie);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM family_photos WHERE group_id = ?').bind(gid).first()).n).toBe(4);
  });

  it('grown-ups set their own photo; a parent or admin can set a child\'s', async () => {
    const { cookie, gid } = await startGroup('look2@example.com');
    const me = (await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ?").bind(gid).first()).user_id;
    const fd = new FormData(); fd.append('photo', photo());
    expect((await postMultipart(`/family/g/${gid}/members/${me}/photo`, fd, cookie)).headers.get('Location')).toContain('done=photo');
    const page = await (await get(`/family/g/${gid}/people`, cookie)).text();
    expect(page).toContain(`/family/g/${gid}/members/${me}/photo?v=`);
    expect((await get(`/family/g/${gid}/members/${me}/photo`, cookie)).status).toBe(200);
    // the photo also shows beside recipes they added
    await env.DB.prepare(`INSERT INTO recipes (id, group_id, title, category, tags, ingredients, steps, source_name, added_by, added_by_name, created_at, updated_at)
      VALUES ('rcp-face-test-1', ?, 'Toast', 'Dinners', '[]', '["bread"]', '["toast it"]', 'Us', ?, 'Priya', 1, 1)`).bind(gid, me).run();
    const homeP = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(homeP.split(`/family/g/${gid}/members/${me}/photo`).length).toBeGreaterThan(2);
    expect(await (await get(`/family/g/${gid}/r/rcp-face-test-1`, cookie)).text()).toContain(`/family/g/${gid}/members/${me}/photo`);
    await post(`/family/g/${gid}/children`, { kid_name: 'Lily', age_band: 'under13', picture: 'fox', kid_pin: '2580', kid_ok: 'yes' }, cookie);
    const lily = (await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ? AND display_name = 'Lily'").bind(gid).first()).user_id;
    const fd2 = new FormData(); fd2.append('photo', photo());
    await postMultipart(`/family/g/${gid}/members/${lily}/photo`, fd2, cookie);
    expect((await env.DB.prepare('SELECT photo_key FROM family_members WHERE user_id = ?').bind(lily).first()).photo_key).toMatch(/^image\/png\|g\//);
    const key = (await (await get(`/family/g/${gid}/people`, cookie)).text()).match(/\/kids\/([A-Za-z0-9_-]{20,40})/)[1];
    const kc = (await post(`/kids/${key}/${lily}`, { pin: '2580' })).headers.get('Set-Cookie').split(';')[0];
    const before = (await env.DB.prepare('SELECT photo_key FROM family_members WHERE user_id = ?').bind(lily).first()).photo_key;
    const fd3 = new FormData(); fd3.append('remove', 'yes');
    await postMultipart(`/family/g/${gid}/members/${lily}/photo`, fd3, kc);
    expect((await env.DB.prepare('SELECT photo_key FROM family_members WHERE user_id = ?').bind(lily).first()).photo_key).toBe(before);
    const rm = new FormData(); rm.append('remove', 'yes');
    await postMultipart(`/family/g/${gid}/members/${me}/photo`, rm, cookie);
    expect((await env.DB.prepare('SELECT photo_key FROM family_members WHERE user_id = ? AND group_id = ?').bind(me, gid).first()).photo_key).toBe(null);
  });

  it('admins choose a colour and their own categories', async () => {
    const { cookie, gid } = await startGroup('look3@example.com');
    await post(`/family/g/${gid}/colour`, { colour: 'blue' }, cookie);
    expect(await (await get(`/family/g/${gid}`, cookie)).text()).toContain('class="fam fc-blue"');
    await post(`/family/g/${gid}/colour`, { colour: 'hotpink' }, cookie);
    expect(await (await get(`/family/g/${gid}`, cookie)).text()).toContain('fc-blue');

    await post(`/family/g/${gid}/categories/add`, { category: 'Christmas' }, cookie);
    await post(`/family/g/${gid}/categories/remove`, { category: 'Drinks' }, cookie);
    const add = await (await get(`/family/g/${gid}/add?mode=type`, cookie)).text();
    expect(add).toContain('Christmas</option>');
    expect(add).not.toContain('Drinks</option>');
  });
});
