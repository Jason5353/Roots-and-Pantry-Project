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

const LINK = 'https://www.bbc.co.uk/food/recipes/cottagepiewithcheesy_93216';

describe('adding recipes from a phone', () => {
  it('sends a signed-out phone to sign in, then back to the shared link', async () => {
    const r = await get(`/family/share?text=${encodeURIComponent(`Look at this! ${LINK}`)}&title=Cottage%20pie`);
    expect(r.status).toBe(303);
    const loc = new URL(r.headers.get('Location'), BASE);
    expect(loc.pathname).toBe('/signin');
    const next = loc.searchParams.get('next');
    expect(next).toBe(`/family/share?url=${encodeURIComponent(LINK)}`);
    const signin = await (await get(`/signin?next=${encodeURIComponent(next)}`)).text();
    expect(signin).toContain('/family/share?url=');

    const { cookie, gid } = await startGroup('share1@example.com');
    await post('/signin', { email: 'share1@example.com', 'cf-turnstile-response': 'dev-pass', next });
    const code = (await outbox('share1@example.com')).find((m) => /code: \d{6}/.test(m.subject)).subject.match(/(\d{6})/)[1];
    const back = await post('/signin/code', { email: 'share1@example.com', code, next });
    expect(back.headers.get('Location')).toBe(next);

    const one = await get(next, cookie);
    expect(one.headers.get('Location')).toBe(`/family/g/${gid}/add?url=${encodeURIComponent(LINK)}&shared=1`);
    const add = await (await get(one.headers.get('Location'), cookie)).text();
    expect(add).toContain(`value="${LINK}"`);
    expect(add).toContain('Link added from your phone');
  });

  it('asks which family when someone is in more than one', async () => {
    const { cookie, gid } = await startGroup('share2@example.com', 'Hartley');
    // One family each to start, so join another family's book (as if invited).
    const { gid: gid2 } = await startGroup('share2b@example.com', 'Lewis');
    const me = (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind('share2@example.com').first()).id;
    await env.DB.prepare("INSERT INTO family_members (group_id, user_id, display_name, role, adult_confirmed_at, joined_at) VALUES (?, ?, 'Jay', 'member', 1, 1)").bind(gid2, me).run();
    const t = await (await get(`/family/share?url=${encodeURIComponent(LINK)}`, cookie)).text();
    expect(t).toContain('Add it to which family?');
    expect(t).toContain(`/family/g/${gid}/add?url=`);
    expect(t).toContain(`/family/g/${gid2}/add?url=`);
    const none = await (await get('/family/share?text=hello', cookie)).text();
    expect(none).toContain("couldn't find a link");
  });

  it('refuses an unsafe next address', async () => {
    const t = await (await get(`/signin?next=${encodeURIComponent('/family/share?url=https://x.example/"><script>')}`)).text();
    expect(t).not.toContain('<script>');
    expect(t).not.toContain('x.example');
  });

  it('grown-ups get the installable app and the phone help page; children do not', async () => {
    const m = await (await env.ASSETS.fetch(new Request(BASE + '/manifest.webmanifest'))).json();
    expect(m.share_target.action).toBe('/family/share');
    const { cookie, gid } = await startGroup('share3@example.com');
    const home = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home).toContain('rel="manifest"');
    expect(home).toContain('Add recipes from your phone');
    const help = await (await get(`/family/g/${gid}/phone`, cookie)).text();
    expect(help).toContain('/family/share?url=');
    expect(help).toContain('Show in Share Sheet');

    await post(`/family/g/${gid}/children`, { kid_name: 'Lily', age_band: 'under13', picture: 'fox', kid_pin: '2580', kid_ok: 'yes' }, cookie);
    const lily = (await env.DB.prepare("SELECT user_id FROM family_members WHERE group_id = ? AND display_name = 'Lily'").bind(gid).first()).user_id;
    const key = (await (await get(`/family/g/${gid}/people`, cookie)).text()).match(/\/kids\/([A-Za-z0-9_-]{20,40})/)[1];
    const kc = (await post(`/kids/${key}/${lily}`, { pin: '2580' })).headers.get('Set-Cookie').split(';')[0];
    const kidHome = await (await get(`/family/g/${gid}`, kc)).text();
    expect(kidHome).not.toContain('rel="manifest"');
    expect((await get(`/family/g/${gid}/phone`, kc)).status).toBe(303);
  });
});
