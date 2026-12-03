import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { matchDeal, productWords } from '../src/localdeals.js';

const BASE = 'https://test-app.example';
let ip = 0;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.104.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}) },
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
const today = new Date().toISOString().slice(0, 10);
const later = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
let n = 0;
async function producer({ name, district, county = 'Shropshire', reach = 'none', status = 'approved' }) {
  const id = `prod-test-${++n}-xxxxxx`;
  const uid = `user-prod-${n}-xxxxxx`;
  const t = 1700000000;
  await env.DB.prepare("INSERT INTO users (id, email, role, created_at) VALUES (?, ?, 'producer', ?)").bind(uid, `p${n}-${Date.now()}@example.com`, t).run();
  await env.DB.prepare(`INSERT INTO producers (id, user_id, business_name, contact_name, phone, postcode, county, description, status, terms_version, terms_accepted_at, created_at, updated_at, slug, district, delivery_reach)
    VALUES (?, ?, ?, 'Ann', '01952 000000', ?, ?, 'Lovely food.', ?, '2026-11-v2', ?, ?, ?, ?, ?, ?)`).bind(id, uid, name, `${district} 1AA`, county, status, t, t, t, `${name.toLowerCase().replace(/\W+/g, '-')}-${n}`, district, reach).run();
  return id;
}
async function deal(producerId, { title, products, code = 'SAVE10', how = 'both', percent = 10, alcohol = 0, url = 'https://shop.example/' }) {
  const id = `deal-test-${++n}-xxxxxx`;
  await env.DB.prepare(`INSERT INTO deals (id, producer_id, title, kind, percent, products, how, redemption, code, online_url, alcohol, starts_on, ends_on, status, created_at, updated_at)
    VALUES (?, ?, ?, 'percent', ?, ?, ?, 'code', ?, ?, ?, ?, ?, 'active', 1, 1)`).bind(id, producerId, title, percent, products, how, code, url, alcohol, today, later).run();
  return id;
}

describe('matching deals to ingredients', () => {
  const d = [{ id: 'a', words: productWords('Cheddar, cheese , eggs') }, { id: 'b', words: productWords('sausages, bacon') }];
  it('matches product words, plurals and singulars', () => {
    expect(matchDeal('100 g mature Cheddar, grated', d)?.id).toBe('a');
    expect(matchDeal('2 free-range eggs', d)?.id).toBe('a');
    expect(matchDeal('1 egg, beaten', d)?.id).toBe('a');
    expect(matchDeal('6 pork sausages', d)?.id).toBe('b');
    expect(matchDeal('1 sausage', d)?.id).toBe('b');
  });
  it('does not match inside other words', () => {
    expect(matchDeal('2 tbsp cheesecloth', d)).toBeNull();
    expect(matchDeal('eggplant', d)).toBeNull();
    expect(matchDeal('salt and pepper', d)).toBeNull();
  });
});

describe('local deals for a family', () => {
  it('asks for the area first; only admins can set it; bad districts are explained', async () => {
    const { cookie, gid } = await startGroup('ld1@example.com');
    expect(await (await get(`/family/g/${gid}/deals`, cookie)).text()).toContain('Set your area');
    let r = await post(`/family/g/${gid}/area`, { area: 'ZZ99', miles: '15' }, cookie);
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('recognise ZZ99');
    r = await post(`/family/g/${gid}/area`, { area: 'tf1 2eb', miles: '20', no_alcohol: 'yes' }, cookie);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}/people?done=area#fold-area`);
    expect(await env.DB.prepare('SELECT area_district, area_miles, no_alcohol FROM family_groups WHERE id = ?').bind(gid).first())
      .toEqual({ area_district: 'TF1', area_miles: 20, no_alcohol: 1 });
  });

  it('shows nearby deals and far-away ones that deliver, matched to recipes and the list', async () => {
    const { cookie, gid } = await startGroup('ld2@example.com', 'Lewis', 'Jason');
    await post(`/family/g/${gid}/area`, { area: 'TF1', miles: '15' }, cookie);
    const dairy = await producer({ name: 'Hollybrook Dairy', district: 'TF2' });
    const nearDeal = await deal(dairy, { title: '10% off all our cheese', products: 'cheese, cheddar', code: 'HOLLY10' });
    const farUk = await producer({ name: 'Devon Bakes', district: 'EX1', county: 'Devon', reach: 'uk' });
    await deal(farUk, { title: '15% off flour', products: 'flour', code: 'DEVON15', how: 'online', percent: 15 });
    const farShop = await producer({ name: 'Exeter Butcher', district: 'EX1', county: 'Devon' });
    await deal(farShop, { title: '10% off sausages', products: 'sausages', code: 'EXE10', how: 'in_person' });
    const pub = await producer({ name: 'Wrekin Ales', district: 'TF1' });
    await deal(pub, { title: '10% off beer', products: 'beer, ale', code: 'ALE10', alcohol: 1 });
    const pending = await producer({ name: 'Not Yet Farm', district: 'TF1', status: 'pending' });
    await deal(pending, { title: 'Pending deal', products: 'milk', code: 'NOPE' });

    const page = await (await get(`/family/g/${gid}/deals`, cookie)).text();
    expect(page).toContain('Hollybrook Dairy');
    expect(page).toContain('HOLLY10');
    expect(page).toContain('Devon Bakes');
    expect(page).toContain('delivers to you');
    expect(page).toContain('Wrekin Ales'); // alcohol shown: no-alcohol setting is off
    expect(page).not.toContain('Exeter Butcher'); // in person only and too far
    expect(page).not.toContain('Not Yet Farm');
    expect(page).toContain(`/family/g/${gid}/deals/${nearDeal}/till`);
    expect(page).not.toContain(`/deals/${'x'}`);

    // No alcohol hides the beer deal.
    await post(`/family/g/${gid}/area`, { area: 'TF1', miles: '15', no_alcohol: 'yes' }, cookie);
    expect(await (await get(`/family/g/${gid}/deals`, cookie)).text()).not.toContain('Wrekin Ales');

    // A recipe with cheese and flour gets green tags.
    const loc = (await postMultipart(`/family/g/${gid}/add`, {
      mode: 'type', rows: '8', title: 'Cheese scones', category: 'Baking & bread', serves: '8', steps: 'Mix.\nBake.', action: 'save',
      amount_0: '225', unit_0: 'g', item_0: 'self-raising flour', amount_1: '100', unit_1: 'g', item_1: 'mature Cheddar, grated', amount_2: '150', unit_2: 'ml', item_2: 'milk',
    }, cookie)).headers.get('Location');
    const recipe = await (await get(loc, cookie)).text();
    expect(recipe).toContain('10% off · Hollybrook Dairy');
    expect(recipe).toContain('15% off · Devon Bakes');
    expect(recipe).toContain('2 local producers have deals on this recipe');
    expect(await (await get(`/family/g/${gid}/deals`, cookie)).text()).toContain('In your recipes: Cheese scones');

    // The shopping list shows the same, beside the items and in a summary.
    await post(`/family/g/${gid}/list/add`, { text: 'cheddar' }, cookie);
    const list = await (await get(`/family/g/${gid}/list`, cookie)).text();
    expect(list).toContain('Save on your list, buy local');
    expect(list).toContain('10% off · Hollybrook Dairy');

    // Show at the till.
    const till = await (await get(`/family/g/${gid}/deals/${nearDeal}/till`, cookie)).text();
    expect(till).toContain('Show this at the till or stall');
    expect(till).toContain('HOLLY10');
    const stranger = await signIn('ld3@example.com');
    expect((await get(`/family/g/${gid}/deals/${nearDeal}/till`, stranger)).status).toBe(404);
    expect((await get(`/family/g/${gid}/deals`, stranger)).status).toBe(404);
  });
});

describe('home page deals and producer totals', () => {
  it('shows a deals strip on the home page and counts each family once a day', async () => {
    const { cookie, gid } = await startGroup('hs1@example.com', 'Stats', 'Jo');
    expect(await (await get(`/family/g/${gid}`, cookie)).text()).toContain('set your area');
    await post(`/family/g/${gid}/area`, { area: 'TF1', miles: '15' }, cookie);
    const pid = await producer({ name: 'Wrekin Bakery', district: 'TF1' });
    const did = await deal(pid, { title: 'Sourdough loaves', products: 'bread', how: 'both' });
    let home = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home).toContain('Deals from producers down the road');
    expect(home).toContain('Sourdough loaves');
    await get(`/family/g/${gid}`, cookie);
    const seen = () => env.DB.prepare("SELECT SUM(n) AS n FROM deal_stats WHERE deal_id = ? AND event = ?").bind(did, 'seen').first().then((r) => r.n);
    expect(await seen()).toBe(1);
    const other = await startGroup('hs2@example.com', 'Other', 'Al');
    await post(`/family/g/${other.gid}/area`, { area: 'TF1', miles: '15' }, other.cookie);
    await get(`/family/g/${other.gid}/deals`, other.cookie);
    expect(await seen()).toBe(2);

    expect((await post(`/family/g/${gid}/deals/${did}/stat`, { ev: 'code' }, cookie)).status).toBe(204);
    await post(`/family/g/${gid}/deals/${did}/stat`, { ev: 'code' }, cookie);
    const go = await get(`/family/g/${gid}/deals/${did}/go`, cookie);
    expect(go.headers.get('Location')).toBe('https://shop.example/');
    await get(`/family/g/${gid}/deals/${did}/till`, cookie);
    const rows = (await env.DB.prepare('SELECT event, n FROM deal_stats WHERE deal_id = ?').bind(did).all()).results;
    expect(Object.fromEntries(rows.map((r) => [r.event, r.n]))).toEqual({ seen: 2, code: 1, shop: 1, till: 1 });
    // nothing about families is kept with the totals
    expect(JSON.stringify(rows)).not.toContain(gid);
    // outsiders can't use another family's links
    expect((await get(`/family/g/${gid}/deals/${did}/go`, other.cookie)).status).toBe(404);
  });

  it('shows the producer their totals on the dashboard', async () => {
    const email = `prodstats${Date.now()}@example.com`;
    const pcookie = await signIn(email);
    const uid = (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()).id;
    const pid = `prod-stats-${Date.now()}`;
    await env.DB.prepare(`INSERT INTO producers (id, user_id, business_name, contact_name, phone, postcode, county, description, status, terms_version, terms_accepted_at, created_at, updated_at, slug, district, delivery_reach)
      VALUES (?, ?, 'Stats Farm', 'Ann', '01952 000000', 'TF1 1AA', 'Shropshire', 'Food.', 'approved', '2026-11-v2', 1, 1, 1, ?, 'TF1', 'none')`).bind(pid, uid, `stats-farm-${Date.now()}`).run();
    const did = await deal(pid, { title: 'Free-range eggs', products: 'eggs' });
    await env.DB.prepare("INSERT INTO deal_stats (day, producer_id, deal_id, event, n) VALUES (?, ?, ?, 'seen', 7), (?, ?, ?, 'code', 3)").bind(today, pid, did, today, pid, did).run();
    const dash = await (await get('/producer', pcookie)).text();
    expect(dash).toContain('How families used your deals');
    expect(dash).toContain('<span class="n">7</span>');
    expect(dash).toContain('we never tell you who saw or used a deal');
  });
});

describe('offer totals for producers', () => {
  it('counts offers seen and tapped, once a day per family, and shows them on the dashboard', async () => {
    const email = `offerstats${Date.now()}@example.com`;
    const pcookie = await signIn(email);
    const uid = (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()).id;
    const pid = `prod-ostats-${Date.now()}`;
    const slug = `offer-farm-${Date.now()}`;
    await env.DB.prepare(`INSERT INTO producers (id, user_id, business_name, contact_name, phone, postcode, county, description, status, terms_version, terms_accepted_at, created_at, updated_at, slug, district, delivery_reach)
      VALUES (?, ?, 'Offer Farm', 'Ann', '01952 000000', 'TF1 1AA', 'Shropshire', 'Food.', 'approved', '2026-11-v2', 1, 1, 1, ?, 'TF1', 'none')`).bind(pid, uid, slug).run();
    const oid = `offer-test-${Date.now()}`;
    await env.DB.prepare(`INSERT INTO offers (id, producer_id, kind, title, price, how, alcohol, starts_on, ends_on, status, created_at, updated_at)
      VALUES (?, ?, 'multibuy', 'Three jars for £10', '£10', 'both', 0, ?, ?, 'active', 1, 1)`).bind(oid, pid, today, later).run();
    const { cookie, gid } = await startGroup(`ofam${Date.now()}@example.com`, 'Offers', 'Kim');
    await post(`/family/g/${gid}/area`, { area: 'TF1', miles: '15' }, cookie);
    const page = await (await get(`/family/g/${gid}/deals`, cookie)).text();
    expect(page).toContain(`/family/g/${gid}/offers/${oid}/go`);
    await get(`/family/g/${gid}/deals`, cookie);
    const go = await get(`/family/g/${gid}/offers/${oid}/go`, cookie);
    expect(go.headers.get('Location')).toBe(`/p/${slug}#offer-${oid}`);
    await get(`/family/g/${gid}/offers/${oid}/go`, cookie);
    const rows = (await env.DB.prepare('SELECT event, n FROM deal_stats WHERE deal_id = ?').bind(oid).all()).results;
    expect(Object.fromEntries(rows.map((r) => [r.event, r.n]))).toEqual({ seen: 1, open: 1 });
    const dash = await (await get('/producer', pcookie)).text();
    expect(dash).toContain('How families used your offers');
    expect(dash).toContain('Tapped to read more');
  });
});
