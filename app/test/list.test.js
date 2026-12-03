import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';

const BASE = 'https://test-app.example';
let ip = 0;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '', headers = {}) => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.103.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}), ...headers },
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
async function startGroup(email, family = 'Hartley', name = 'Dave') {
  const cookie = await signIn(email);
  const r = await post('/family/new', { family_name: family, display_name: name, adult: 'yes' }, cookie);
  return { cookie, gid: r.headers.get('Location').match(/\/family\/g\/([^/?]+)/)[1] };
}
async function addMember(adminCookie, gid, email, name) {
  await post(`/family/g/${gid}/invite`, { invite_name: name, invite_email: email, role: 'member' }, adminCookie);
  const token = (await outbox(email))[0].body.match(/\/family\/join\/([A-Za-z0-9_-]+)/)[1];
  const cookie = await signIn(email, `/family/join/${token}`);
  const accept = (await get(`/family/join/${token}`, cookie)).headers.get('Location');
  await post(accept, { display_name: name, adult: 'yes' }, cookie);
  return cookie;
}
const recipe = {
  mode: 'type', rows: '8', title: 'Pancakes', category: 'Breakfast & brunch', serves: '4', steps: 'Mix.\nFry.', action: 'save',
  amount_0: '100', unit_0: 'g', item_0: 'plain flour', amount_1: '2', unit_1: '', item_1: 'eggs',
  amount_2: '', unit_2: '', item_2: '# To serve', amount_3: '', unit_3: '', item_3: 'lemon and sugar',
};
const items = (gid) => env.DB.prepare('SELECT * FROM list_items WHERE group_id = ? ORDER BY created_at, rowid').bind(gid).all().then((r) => r.results);

describe('shopping list', () => {
  it('adds a recipe at the chosen serves, groups it, and re-adding replaces it', async () => {
    const { cookie, gid } = await startGroup('list1@example.com', 'Shah', 'Raj');
    const rid = (await postMultipart(`/family/g/${gid}/add`, recipe, cookie)).headers.get('Location').match(/\/r\/([^?]+)/)[1];
    const page = await (await get(`/family/g/${gid}/r/${rid}`, cookie)).text();
    expect(page).toContain('Add to shopping list');
    expect(page).toContain('id="listserves" value="4"');
    const r = await post(`/family/g/${gid}/r/${rid}/list`, { serves: '8' }, cookie);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}/r/${rid}?done=listed-3`);
    expect(await (await get(r.headers.get('Location'), cookie)).text()).toContain('3 ingredients added to the');
    expect((await items(gid)).map((i) => i.text)).toEqual(['200 g plain flour', '4 eggs', 'lemon and sugar']);
    await post(`/family/g/${gid}/r/${rid}/list`, { serves: '2' }, cookie);
    expect((await items(gid)).map((i) => i.text)).toEqual(['50 g plain flour', '1 eggs', 'lemon and sugar']);

    const list = await (await get(`/family/g/${gid}/list`, cookie)).text();
    expect(list).toContain(`<a href="/family/g/${gid}/r/${rid}">Pancakes</a>`);
    expect(list).toContain('Added by Raj');
    expect(list).toContain('3 to get.');
    expect(list).toContain('<span class="count" aria-hidden="true">3</span>');
  });

  it('is shared: anyone in the family can add, tick and remove; others are kept out', async () => {
    const { cookie, gid } = await startGroup('list2@example.com', 'Evans', 'Gwen');
    const bo = await addMember(cookie, gid, 'list3@example.com', 'Bo');
    await post(`/family/g/${gid}/list/add`, { text: '  oat   milk ' }, bo);
    await post(`/family/g/${gid}/list/add`, { text: 'bin bags' }, cookie);
    const [milk, bags] = await items(gid);
    expect(milk).toMatchObject({ text: 'oat milk', added_by_name: 'Bo', recipe_id: null });
    let list = await (await get(`/family/g/${gid}/list`, cookie)).text();
    expect(list).toContain('✏️ Extras');
    expect(list).toContain('Added by Bo, Gwen');

    // Tick without JavaScript, then untick with it.
    expect((await post(`/family/g/${gid}/list/${milk.id}/tick`, {}, cookie)).headers.get('Location')).toBe(`/family/g/${gid}/list#i-${milk.id}`);
    list = await (await get(`/family/g/${gid}/list`, bo)).text();
    expect(list).toContain('Gwen got it');
    const j = await post(`/family/g/${gid}/list/${milk.id}/tick`, {}, bo, { Accept: 'application/json' });
    expect(await j.json()).toEqual({ done: false, by: '' });

    const stranger = await signIn('list4@example.com');
    expect((await get(`/family/g/${gid}/list`, stranger)).status).toBe(404);
    expect((await post(`/family/g/${gid}/list/${bags.id}/remove`, {}, stranger)).status).toBe(404);

    expect(await (await post(`/family/g/${gid}/list/${bags.id}/remove`, {}, bo, { Accept: 'application/json' })).json()).toEqual({ removed: true });
    expect((await items(gid)).map((i) => i.text)).toEqual(['oat milk']);
  });

  it('clears ticked items, empties the list, and clean-up removes old ticked items', async () => {
    const { cookie, gid } = await startGroup('list5@example.com', 'Reed', 'Al');
    for (const text of ['eggs', 'milk', 'bread']) await post(`/family/g/${gid}/list/add`, { text }, cookie);
    const [eggs] = await items(gid);
    await post(`/family/g/${gid}/list/${eggs.id}/tick`, {}, cookie);
    expect(await (await get(`/family/g/${gid}/list`, cookie)).text()).toContain('Clear 1 ticked item');
    await post(`/family/g/${gid}/list/clear-done`, {}, cookie);
    expect((await items(gid)).map((i) => i.text)).toEqual(['milk', 'bread']);
    await post(`/family/g/${gid}/list/empty`, {}, cookie);
    expect(await items(gid)).toEqual([]);
    expect(await (await get(`/family/g/${gid}/list`, cookie)).text()).toContain('Nothing on the list');
  });
});
