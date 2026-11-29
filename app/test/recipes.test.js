import { describe, it, expect, vi, afterEach } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import bbc from './fixtures/bbc-style.html?raw';
import noRecipe from './fixtures/no-recipe.html?raw';
import { badHost } from '../src/recipes.js';

const BASE = 'https://test-app.example';
let ip = 0;
const get = (path, cookie = '') => exports.default.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' }));
const post = (path, data, cookie = '') => exports.default.fetch(new Request(BASE + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': `198.51.101.${(ip++ % 250) + 1}`, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(data).toString(),
}));
const outbox = (to) => env.DB.prepare('SELECT * FROM dev_outbox WHERE to_email = ? ORDER BY id DESC').bind(to).all().then((r) => r.results);

async function signIn(email, next = '/producer') {
  await post('/signin', { email, 'cf-turnstile-response': 'dev-pass', next });
  const code = (await outbox(email)).find((m) => /code: \d{6}/.test(m.subject)).subject.match(/(\d{6})/)[1];
  const r = await post('/signin/code', { email, code, next });
  return r.headers.get('Set-Cookie').split(';')[0];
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

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
// Pretend to be the recipe website and its image server.
function fakeWeb(pages) {
  const real = globalThis.fetch;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url in pages) {
      const p = pages[url];
      if (typeof p === 'number') return new Response('nope', { status: p });
      if (p instanceof Uint8Array) return new Response(p, { headers: { 'content-type': 'image/jpeg' } });
      return new Response(p, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    return real(input, init);
  });
}
afterEach(() => vi.restoreAllMocks());

const PAGE = 'https://www.bbcgoodfood.com/recipes/honey-chicken';

describe('adding a recipe from a link', () => {
  it('shows the add page in the family look', async () => {
    const { cookie, gid } = await startGroup('add1@example.com');
    const t = await (await get(`/family/g/${gid}/add`, cookie)).text();
    expect(t).toContain('Share a recipe with the family');
    expect(t).toContain('name="url"');
    expect(t).toContain('/family.css');
  });

  it('reads the page, saves the recipe and its photo, and shows it', async () => {
    const { cookie, gid } = await startGroup('add2@example.com', 'Shah', 'Raj');
    fakeWeb({ [PAGE]: bbc, 'https://images.example.com/honey-chicken.jpg': JPEG });
    const r = await post(`/family/g/${gid}/add`, { url: PAGE, category: '', note: 'Kids love it' }, cookie);
    if (r.status !== 303) console.log((await r.text()).match(/<p class="error"[^<]*<\/p>/)?.[0]);
    expect(r.status).toBe(303);
    const loc = r.headers.get('Location');
    expect(loc).toMatch(new RegExp(`^/family/g/${gid}/r/[A-Za-z0-9_-]+\\?done=added$`));
    const page = await (await get(loc, cookie)).text();
    expect(page).toContain('<h1>Honey chicken</h1>');
    expect(page).toContain('4 skinless chicken breasts, cut into chunks');
    expect(page).toContain('Toss the chicken in the cornflour.');
    expect(page).toContain('BBC Good Food');
    expect(page).toContain('Added by <b>Raj</b>');
    expect(page).toContain('“Kids love it”');
    expect(page).toContain('Serves 4');
    expect(page).toContain('data-base="4"');
    expect(page).toContain('/family-recipe.js');

    const rid = loc.match(/\/r\/([^?]+)/)[1];
    const photo = await get(`/family/g/${gid}/r/${rid}/photo`, cookie);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('Content-Type')).toBe('image/jpeg');
    expect(photo.headers.get('Cache-Control')).toContain('private');
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(JPEG);

    // Home page now lists it, and search finds it by ingredient.
    const home = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home).toContain('1 recipe saved by the family');
    expect(home).toContain('Just added');
    expect(home).toContain('Honey chicken');
    expect(await (await get(`/family/g/${gid}?q=soy+sauce`, cookie)).text()).toContain('1 recipe matching');
    expect(await (await get(`/family/g/${gid}?q=lamb`, cookie)).text()).toContain('Nothing matches that yet');

    // Same link again (tracking bits ignored) is spotted.
    const again = await post(`/family/g/${gid}/add`, { url: `${PAGE}/?utm_source=facebook#top` }, cookie);
    expect(await again.text()).toContain('already saved that one');

    // Outsiders see nothing, not even the photo.
    const stranger = await signIn('nosy2@example.com');
    expect((await get(loc, stranger)).status).toBe(404);
    expect((await get(`/family/g/${gid}/r/${rid}/photo`, stranger)).status).toBe(404);
  });

  it('explains when a page has no recipe, and logs the site', async () => {
    const { cookie, gid } = await startGroup('add3@example.com');
    const url = 'https://blog.example.com/my-weekend';
    fakeWeb({ [url]: noRecipe });
    const r = await post(`/family/g/${gid}/add`, { url }, cookie);
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('find a recipe on that page');
    const log = await env.DB.prepare('SELECT host, problem FROM import_failures WHERE url = ?').bind(url).first();
    expect(log).toEqual({ host: 'blog.example.com', problem: 'No recipe found on page' });
  });

  it('explains when a site refuses', async () => {
    const { cookie, gid } = await startGroup('add4@example.com');
    const url = 'https://blocked.example.com/recipe';
    fakeWeb({ [url]: 403 });
    const r = await post(`/family/g/${gid}/add`, { url }, cookie);
    expect(await r.text()).toContain('let us in');
  });

  it('refuses links to our own site, local names and bare IP addresses', async () => {
    for (const u of ['http://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://app.rootsandpantry.co.uk/admin', 'ftp://example.com/x', 'https://intranet/x', 'https://a:b@example.com/x']) {
      expect(badHost(new URL(u))).toBe(true);
    }
    expect(badHost(new URL('https://www.bbc.co.uk/food/recipes/cottagepiewithcheesy_93216'))).toBe(false);
    const { cookie, gid } = await startGroup('add5@example.com');
    expect(await (await post(`/family/g/${gid}/add`, { url: 'http://localhost/x' }, cookie)).text()).toContain('Only links to recipe websites');
    expect(await (await post(`/family/g/${gid}/add`, { url: 'not a link' }, cookie)).text()).toContain('look like a web link');
  });
});

describe('deleting', () => {
  it('only the person who added it or an admin can delete; the photo goes too', async () => {
    const { cookie, gid } = await startGroup('del1@example.com', 'Reed', 'Al');
    const member = await addMember(cookie, gid, 'del2@example.com', 'Bo');
    fakeWeb({ [PAGE]: bbc, 'https://images.example.com/honey-chicken.jpg': JPEG });
    const loc = (await post(`/family/g/${gid}/add`, { url: PAGE }, cookie)).headers.get('Location');
    const rid = loc.match(/\/r\/([^?]+)/)[1];
    const key = (await env.DB.prepare('SELECT photo_key FROM recipes WHERE id = ?').bind(rid).first()).photo_key;
    expect(await env.PHOTOS.head(key)).not.toBeNull();

    expect(await (await get(`/family/g/${gid}/r/${rid}`, member)).text()).not.toContain('Yes, delete it');
    await post(`/family/g/${gid}/r/${rid}/delete`, {}, member);
    expect(await env.DB.prepare('SELECT 1 FROM recipes WHERE id = ?').bind(rid).first()).not.toBeNull();

    const r = await post(`/family/g/${gid}/r/${rid}/delete`, {}, cookie);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}?done=deleted`);
    expect(await env.DB.prepare('SELECT 1 FROM recipes WHERE id = ?').bind(rid).first()).toBeNull();
    expect(await env.PHOTOS.head(key)).toBeNull();
  });

  it('deleting the family group deletes its recipes and photos', async () => {
    const { cookie, gid } = await startGroup('del3@example.com', 'Gone', 'Cy');
    fakeWeb({ [PAGE]: bbc, 'https://images.example.com/honey-chicken.jpg': JPEG });
    await post(`/family/g/${gid}/add`, { url: PAGE }, cookie);
    await post(`/family/g/${gid}/delete`, { confirm: 'yes' }, cookie);
    expect(await env.DB.prepare('SELECT 1 FROM recipes WHERE group_id = ?').bind(gid).first()).toBeNull();
    expect((await env.PHOTOS.list({ prefix: `g/${gid}/` })).objects).toHaveLength(0);
  });
});

const postMultipart = (path, fields, cookie) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return exports.default.fetch(new Request(BASE + path, {
    method: 'POST', redirect: 'manual',
    headers: { Origin: BASE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '198.51.102.7', Cookie: cookie },
    body: fd,
  }));
};
// A tiny "JPEG" with an Exif (APP1) segment holding a fake location.
const EXIF_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x47, 0x50, 0x53, 0x21, 0x21, 0x21, 0xff, 0xdb, 0x00, 0x04, 0x01, 0x02, 0xff, 0xda, 0x00, 0x02, 0x09, 0x09, 0xff, 0xd9]);
const typed = (extra = {}) => ({
  mode: 'type', rows: '8', title: "Nana's Victoria sponge", category: 'Baking & bread', serves: '8', prep: '20', cook: '25',
  amount_0: '225', unit_0: 'g', item_0: 'butter, softened',
  amount_1: '225', unit_1: 'g', item_1: 'caster sugar',
  amount_2: '4', unit_2: '', item_2: 'eggs',
  amount_3: '', unit_3: '', item_3: '# For the filling',
  amount_4: '3', unit_4: 'tbsp', item_4: 'strawberry jam',
  steps: '1. Heat the oven to 180C.\n2. Cream the butter and sugar.\n\nBake for 25 minutes.',
  from: "Nan's recipe book", note: 'Always a winner', action: 'save', ...extra,
});

describe('typing a recipe in', () => {
  it('shows the form with ingredient rows', async () => {
    const { cookie, gid } = await startGroup('type1@example.com');
    const t = await (await get(`/family/g/${gid}/add?mode=type`, cookie)).text();
    expect(t).toContain('enctype="multipart/form-data"');
    expect(t).toContain('name="item_7"');
    expect(t).not.toContain('name="item_8"');
    expect(t).toContain('/family-add.js');
  });

  it('saves it with headings, numbered steps tidied, and a photo without its location data', async () => {
    const { cookie, gid } = await startGroup('type2@example.com', 'Evans', 'Gwen');
    const r = await postMultipart(`/family/g/${gid}/add`, { ...typed(), photo: new File([EXIF_JPEG], 'cake.jpg', { type: 'image/jpeg' }) }, cookie);
    expect(r.status).toBe(303);
    const loc = r.headers.get('Location');
    const page = await (await get(loc, cookie)).text();
    expect(page).toContain('<h1>Nana&#39;s Victoria sponge</h1>');
    expect(page).toContain('225 g butter, softened');
    expect(page).toContain('<li class="head">For the filling</li>');
    expect(page).toContain('3 tbsp strawberry jam');
    expect(page).toContain('<p>Heat the oven to 180C.</p>');
    expect(page).toContain('Typed in by <b>Gwen</b>');
    expect(page).toContain('From: Nan&#39;s recipe book');
    const rid = loc.match(/\/r\/([^?]+)/)[1];
    const row = await env.DB.prepare('SELECT source_url, serves, total_mins, category FROM recipes WHERE id = ?').bind(rid).first();
    expect(row).toEqual({ source_url: null, serves: 8, total_mins: 45, category: 'Baking & bread' });
    const saved = new Uint8Array(await (await get(`/family/g/${gid}/r/${rid}/photo`, cookie)).arrayBuffer());
    expect(saved.length).toBe(EXIF_JPEG.length - 10);
    expect(String.fromCharCode(...saved)).not.toContain('GPS');
  });

  it('keeps what was typed and explains problems', async () => {
    const { cookie, gid } = await startGroup('type3@example.com');
    let r = await postMultipart(`/family/g/${gid}/add`, typed({ title: '' }), cookie);
    expect(r.status).toBe(400);
    let t = await r.text();
    expect(t).toContain('Give the recipe a name.');
    expect(t).toContain('value="strawberry jam"');
    r = await postMultipart(`/family/g/${gid}/add`, typed({ amount_0: 'lots' }), cookie);
    expect(await r.text()).toContain('isn&#39;t an amount we can scale');
    r = await postMultipart(`/family/g/${gid}/add`, typed({ serves: '' }), cookie);
    expect(await r.text()).toContain('how many it serves');
    r = await postMultipart(`/family/g/${gid}/add`, { ...typed(), photo: new File([new TextEncoder().encode('not a photo')], 'x.jpg', { type: 'image/jpeg' }) }, cookie);
    expect(await r.text()).toContain('isn&#39;t a photo we can use');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes WHERE group_id = ?').bind(gid).first()).toEqual({ n: 0 });
  });

  it('adds more ingredient rows without saving', async () => {
    const { cookie, gid } = await startGroup('type4@example.com');
    const r = await postMultipart(`/family/g/${gid}/add`, typed({ action: 'more' }), cookie);
    const t = await r.text();
    expect(t).toContain('name="item_12"');
    expect(t).toContain('value="caster sugar"');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes WHERE group_id = ?').bind(gid).first()).toEqual({ n: 0 });
  });
});

describe('editing', () => {
  async function typedRecipe(cookie, gid, extra = {}) {
    const r = await postMultipart(`/family/g/${gid}/add`, { ...typed(), photo: new File([EXIF_JPEG], 'cake.jpg', { type: 'image/jpeg' }), ...extra }, cookie);
    return r.headers.get('Location').match(/\/r\/([^?]+)/)[1];
  }

  it('fills the form from the recipe, saves changes and swaps the photo', async () => {
    const { cookie, gid } = await startGroup('edit1@example.com', 'Lewis', 'Jason');
    const rid = await typedRecipe(cookie, gid);
    const page = await (await get(`/family/g/${gid}/r/${rid}`, cookie)).text();
    expect(page).toContain(`href="/family/g/${gid}/r/${rid}/edit">Edit</a>`);
    const form = await (await get(`/family/g/${gid}/r/${rid}/edit`, cookie)).text();
    expect(form).toContain('Edit recipe');
    expect(form).toContain('value="Nana&#39;s Victoria sponge"');
    expect(form).toContain('value="caster sugar"');
    expect(form).toContain('value="# For the filling"');
    expect(form).toContain('Heat the oven to 180C.\nCream the butter and sugar.');
    expect(form).toContain('value="Nan&#39;s recipe book"');
    expect(form).toContain('Remove this photo');
    expect(form).toContain('Save changes');
    const oldKey = (await env.DB.prepare('SELECT photo_key FROM recipes WHERE id = ?').bind(rid).first()).photo_key;

    const r = await postMultipart(`/family/g/${gid}/r/${rid}/edit`, { ...typed({ title: 'Victoria sponge (gluten free)', serves: '10', amount_1: '200' }), photo: new File([JPEG], 'new.jpg', { type: 'image/jpeg' }) }, cookie);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}/r/${rid}?done=edited`);
    const after = await (await get(`/family/g/${gid}/r/${rid}?done=edited`, cookie)).text();
    expect(after).toContain('Changes saved.');
    expect(after).toContain('<h1>Victoria sponge (gluten free)</h1>');
    expect(after).toContain('200 g caster sugar');
    expect(after).toContain('Added by <b>Jason</b>');
    const row = await env.DB.prepare('SELECT photo_key, serves, created_at, updated_at FROM recipes WHERE id = ?').bind(rid).first();
    expect(row.serves).toBe(10);
    expect(row.photo_key).not.toBe(oldKey);
    expect(await env.PHOTOS.head(oldKey)).toBeNull();
    expect(new Uint8Array(await (await get(`/family/g/${gid}/r/${rid}/photo`, cookie)).arrayBuffer())).toEqual(JPEG);
  });

  it('can remove the photo, and keeps what was typed when something is wrong', async () => {
    const { cookie, gid } = await startGroup('edit2@example.com');
    const rid = await typedRecipe(cookie, gid);
    const key = (await env.DB.prepare('SELECT photo_key FROM recipes WHERE id = ?').bind(rid).first()).photo_key;
    const bad = await postMultipart(`/family/g/${gid}/r/${rid}/edit`, typed({ title: 'New name', steps: '' }), cookie);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('value="New name"');
    await postMultipart(`/family/g/${gid}/r/${rid}/edit`, typed({ remove_photo: 'yes' }), cookie);
    expect((await env.DB.prepare('SELECT photo_key FROM recipes WHERE id = ?').bind(rid).first()).photo_key).toBeNull();
    expect(await env.PHOTOS.head(key)).toBeNull();
    expect((await get(`/family/g/${gid}/r/${rid}/photo`, cookie)).status).toBe(404);
  });

  it('a linked recipe keeps its link and credit', async () => {
    const { cookie, gid } = await startGroup('edit3@example.com');
    fakeWeb({ [PAGE]: bbc, 'https://images.example.com/honey-chicken.jpg': JPEG });
    const rid = (await post(`/family/g/${gid}/add`, { url: PAGE }, cookie)).headers.get('Location').match(/\/r\/([^?]+)/)[1];
    const form = await (await get(`/family/g/${gid}/r/${rid}/edit`, cookie)).text();
    expect(form).toContain('The link and credit stay as they are');
    expect(form).not.toContain('id="from"');
    expect(form).toContain('value="skinless chicken breasts, cut into chunks"');
    await postMultipart(`/family/g/${gid}/r/${rid}/edit`, {
      mode: 'type', rows: '4', title: 'Honey chicken', category: 'Dinners', serves: '4', steps: 'Toss the chicken.\nFry it.',
      amount_0: '6', unit_0: '', item_0: 'skinless chicken breasts', action: 'save',
    }, cookie);
    const row = await env.DB.prepare('SELECT source_url, source_name, ingredients, photo_key FROM recipes WHERE id = ?').bind(rid).first();
    expect(row.source_url).toBe(PAGE);
    expect(row.source_name).toBe('BBC Good Food');
    expect(JSON.parse(row.ingredients)).toEqual(['6 skinless chicken breasts']);
    expect(row.photo_key).not.toBeNull();
  });

  it('only the person who added it, or an admin, can edit', async () => {
    const { cookie, gid } = await startGroup('edit4@example.com', 'Reed', 'Al');
    const member = await addMember(cookie, gid, 'edit5@example.com', 'Bo');
    const rid = await typedRecipe(cookie, gid);
    expect(await (await get(`/family/g/${gid}/r/${rid}`, member)).text()).not.toContain('/edit">Edit</a>');
    expect((await get(`/family/g/${gid}/r/${rid}/edit`, member)).status).toBe(303);
    await postMultipart(`/family/g/${gid}/r/${rid}/edit`, typed({ title: 'Hacked' }), member);
    expect((await env.DB.prepare('SELECT title FROM recipes WHERE id = ?').bind(rid).first()).title).toBe("Nana's Victoria sponge");
    // Bo's own recipe: Bo can edit it, and so can Al (admin).
    const bos = await typedRecipe(member, gid, { title: 'Bo bake' });
    expect((await get(`/family/g/${gid}/r/${bos}/edit`, member)).status).toBe(200);
    expect((await get(`/family/g/${gid}/r/${bos}/edit`, cookie)).status).toBe(200);
    const stranger = await signIn('edit6@example.com');
    expect((await get(`/family/g/${gid}/r/${bos}/edit`, stranger)).status).toBe(404);
  });
});

describe('favourites', () => {
  it('each person has their own hearts, shown on cards, the recipe page and the Favourites tab', async () => {
    const { cookie, gid } = await startGroup('fav1@example.com', 'Hart', 'Dave');
    const priya = await addMember(cookie, gid, 'fav2@example.com', 'Priya');
    fakeWeb({ [PAGE]: bbc, 'https://images.example.com/honey-chicken.jpg': JPEG });
    const rid = (await post(`/family/g/${gid}/add`, { url: PAGE }, cookie)).headers.get('Location').match(/\/r\/([^?]+)/)[1];

    expect(await (await get(`/family/g/${gid}/favourites`, cookie)).text()).toContain('Nothing here yet');
    // Without JavaScript: a normal post, back to the card.
    const r = await post(`/family/g/${gid}/r/${rid}/fav`, { back: `/family/g/${gid}?c=Dinners` }, cookie);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}?c=Dinners#r-${rid}`);
    const home = await (await get(`/family/g/${gid}`, cookie)).text();
    expect(home).toContain('aria-pressed="true"');
    expect(await (await get(`/family/g/${gid}/r/${rid}`, cookie)).text()).toContain('In your favourites');
    const favs = await (await get(`/family/g/${gid}/favourites`, cookie)).text();
    expect(favs).toContain('1 recipe you&#39;ve hearted');
    expect(favs).toContain('Honey chicken');
    // Priya's hearts are her own.
    expect(await (await get(`/family/g/${gid}/favourites`, priya)).text()).toContain('Nothing here yet');
    expect(await (await get(`/family/g/${gid}`, priya)).text()).not.toContain('aria-pressed="true"');

    // With JavaScript: JSON answer, toggles off.
    const j = await exports.default.fetch(new Request(`${BASE}/family/g/${gid}/r/${rid}/fav`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie }, body: '',
    }));
    expect(await j.json()).toEqual({ fav: false });
    expect(await (await get(`/family/g/${gid}/favourites`, cookie)).text()).toContain('Nothing here yet');
  });

  it('ignores outside "back" links, keeps outsiders out, and clears hearts when someone leaves', async () => {
    const { cookie, gid } = await startGroup('fav3@example.com', 'Hill', 'Ann');
    const bo = await addMember(cookie, gid, 'fav4@example.com', 'Bo');
    const rid = (await postMultipart(`/family/g/${gid}/add`, typed(), cookie)).headers.get('Location').match(/\/r\/([^?]+)/)[1];
    const r = await post(`/family/g/${gid}/r/${rid}/fav`, { back: 'https://evil.example/' }, bo);
    expect(r.headers.get('Location')).toBe(`/family/g/${gid}#r-${rid}`);
    const stranger = await signIn('fav5@example.com');
    expect((await post(`/family/g/${gid}/r/${rid}/fav`, {}, stranger)).status).toBe(404);
    const boId = (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind('fav4@example.com').first()).id;
    expect(await env.DB.prepare('SELECT 1 FROM favourites WHERE user_id = ?').bind(boId).first()).not.toBeNull();
    await post(`/family/g/${gid}/leave`, {}, bo);
    expect(await env.DB.prepare('SELECT 1 FROM favourites WHERE user_id = ?').bind(boId).first()).toBeNull();
  });
});
