import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';

const BASE = 'https://test-app.example';
let ipN = 0;
const ip = () => `203.0.113.${(ipN++ % 250) + 1}`;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': ip(), ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(data).toString(),
}));
const outbox = (to) => env.DB.prepare('SELECT * FROM dev_outbox WHERE to_email = ? ORDER BY id DESC').bind(to).all().then((r) => r.results);
const OWNER = 'hello@rootsandpantry.co.uk';

async function signIn(email) {
  await post('/signin', { email, 'cf-turnstile-response': 'dev-pass' });
  const code = (await outbox(email)).find((m) => /code: \d{6}/.test(m.subject)).subject.match(/(\d{6})/)[1];
  const r = await post('/signin/code', { email, code });
  expect(r.status).toBe(303);
  return r.headers.get('Set-Cookie').split(';')[0];
}

async function startGroup(email, family, name) {
  const cookie = await signIn(email);
  const r = await post('/family/new', { family_name: family, display_name: name, adult: 'yes' }, cookie);
  expect(r.status).toBe(303);
  return { cookie, gid: r.headers.get('Location').match(/\/family\/g\/([^/?]+)\//)[1] };
}

describe('Admin → Families', () => {
  it('lists families with numbers and admin emails, but no private content', async () => {
    const { gid, cookie } = await startGroup('fam-admin1@example.com', 'Pendleton', 'Mags');
    await post(`/family/g/${gid}/area`, { area: 'TF1 1AA', miles: '15' }, cookie);
    const owner = await signIn(OWNER);
    const list = await get('/admin/families', owner);
    expect(list.status).toBe(200);
    const t = await list.text();
    expect(t).toContain('Pendleton Family Recipes');
    expect(t).toContain('TF1');
    const found = await get('/admin/families?q=fam-admin1', owner).then((r) => r.text());
    expect(found).toContain('Pendleton');
    const none = await get('/admin/families?q=nobody-at-all', owner).then((r) => r.text());
    expect(none).toContain('No families match');

    const detail = await get(`/admin/families/${gid}`, owner);
    expect(detail.status).toBe(200);
    const d = await detail.text();
    expect(d).toContain('fam-admin1@example.com');
    expect(d).toContain('Email the admins');
    const seen = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.family_viewed' AND target = ?").bind(gid).first();
    expect(seen.n).toBe(1);
    expect(d).not.toContain('opened this family');
    const again = await get(`/admin/families/${gid}`, owner).then((r) => r.text());
    expect(again).toContain('Last opened before now by');

    const areas = await get('/admin/families/areas', owner);
    expect(areas.status).toBe(200);
    expect(await areas.text()).toContain('Families waiting for producers');
    const csv = await get('/admin/families/areas.csv', owner);
    expect(csv.headers.get('Content-Type')).toContain('text/csv');
    expect(await csv.text()).toMatch(/^district,town,council_area/);
  });

  it('is hidden from family members who are not staff', async () => {
    const { cookie } = await startGroup('fam-admin2@example.com', 'Quarry', 'Sam');
    expect((await get('/admin/families', cookie)).status).toBe(404);
  });

  it('emails the admins, pauses and reinstates a family', async () => {
    const { gid, cookie } = await startGroup('fam-admin3@example.com', 'Rowley', 'Jo');
    const owner = await signIn(OWNER);
    const bad = await post(`/admin/families/${gid}/email`, { subject: 'Hi', message: '' }, owner);
    expect(bad.status).toBe(400);
    const ok = await post(`/admin/families/${gid}/email`, { subject: 'About your book', message: 'Hello Jo, just checking in.' }, owner);
    expect(ok.status).toBe(303);
    expect((await outbox('fam-admin3@example.com'))[0].subject).toBe('About your book');

    expect((await post(`/admin/families/${gid}/pause`, { reason: '' }, owner)).status).toBe(400);
    expect((await post(`/admin/families/${gid}/pause`, { reason: 'A safety report' }, owner)).status).toBe(303);
    const blocked = await get(`/family/g/${gid}`, cookie);
    expect(blocked.status).toBe(403);
    expect(await blocked.text()).toContain('A safety report');
    expect((await get(`/family/g/${gid}/download.json`, cookie)).status).toBe(200);

    expect((await post(`/admin/families/${gid}/reinstate`, {}, owner)).status).toBe(303);
    expect((await get(`/family/g/${gid}`, cookie)).status).toBe(200);
  });

  it('lets moderators see admin emails but only the owner delete', async () => {
    const { gid } = await startGroup('fam-admin4@example.com', 'Stokes', 'Ann');
    const mod = await signIn('mod-fam@example.com');
    await env.DB.prepare("UPDATE users SET role = 'moderator' WHERE email = 'mod-fam@example.com'").run();
    const d = await get(`/admin/families/${gid}`, mod).then((r) => r.text());
    expect(d).toContain('fam-admin4@example.com');
    expect(d).not.toContain('Delete this family');
    expect((await post(`/admin/families/${gid}/delete`, { confirm_name: 'Stokes' }, mod)).status).toBe(404);

    const owner = await signIn(OWNER);
    expect((await post(`/admin/families/${gid}/delete`, { confirm_name: 'Wrong' }, owner)).status).toBe(400);
    expect((await post(`/admin/families/${gid}/delete`, { confirm_name: 'stokes' }, owner)).status).toBe(303);
    expect(await env.DB.prepare('SELECT id FROM family_groups WHERE id = ?').bind(gid).first()).toBeNull();
  });
});
