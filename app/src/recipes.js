// Recipes in a family group: add from a link (importer copied from the Lewis family site),
// the recipe page, delete, the photo, and the cards on the family home.
// Photos go in the R2 bucket bound as PHOTOS (EU). Without the binding, recipes save without a photo.
import { html, raw, now, randomId, clean as cleanText } from './util.js';
import { errorList } from './layout.js';
import { rateLimit, audit } from './services.js';
import { famPage, membership, avatar } from './family.js';
import { extractRecipe, pickCategory, pickTags, normaliseUrl } from './importer/parse.js';
import { buildManualRecipe, UNITS, splitIngredient } from './importer/manual.js';
import { dealsForFamily, matchDeal, dealTag } from './localdeals.js';
import { isChild, isUnder13 } from './children.js';
import { catsOf, facesFor } from './familylook.js';

export const CATEGORIES = ['Dinners', 'Sunday roast & sides', 'Light bites & lunch', 'Breakfast & brunch', 'Baking & bread', 'Desserts & treats', 'Drinks'];
export const MAX_RECIPES_PER_GROUP = 250; // fair use, stated in the FAQ
const IMPORTS_PER_GROUP_PER_HOUR = 30;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // photos fetched from recipe sites
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // photos people upload (the page shrinks them first when it can)
const START_ROWS = 8, MORE_ROWS = 5, MAX_ROWS = 100;
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const DAY = 86400;

export const mins = (m) => {
  if (!m) return '';
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hr${h > 1 ? 's' : ''}${r ? ` ${r} min` : ''}` : `${r} min`;
};
const fmtDate = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(t * 1000));
const json = (s, d = []) => { try { return JSON.parse(s); } catch { return d; } };

// ---------- data ----------

// userId: whose hearts to show (fav = 1 when it's one of their favourites).
export const recipesFor = (env, groupId, userId = '') => env.DB.prepare(
  `SELECT r.id, r.title, r.description, r.category, r.tags, r.cuisine, r.total_mins, r.prep_mins, r.cook_mins, r.ingredients, r.source_name, r.photo_key, r.added_by_name, r.created_at,
     f.created_at AS fav_at
   FROM recipes r LEFT JOIN favourites f ON f.recipe_id = r.id AND f.user_id = ?
   WHERE r.group_id = ? ORDER BY r.created_at DESC LIMIT ?`,
).bind(userId, groupId, MAX_RECIPES_PER_GROUP + 50).all().then((r) => r.results);

const getRecipe = (env, groupId, id) => env.DB.prepare('SELECT * FROM recipes WHERE id = ? AND group_id = ?').bind(id, groupId).first();

// ---------- cards (home page) ----------

// The heart: a tiny form, so it works without JavaScript (family-fav.js saves without reloading).
export function heart(gid, r, back) {
  const on = Boolean(r.fav_at);
  return html`<form method="post" action="/family/g/${gid}/r/${r.id}/fav" class="favform" data-fav>
    <input type="hidden" name="back" value="${back}" />
    <button type="submit" class="heart" aria-pressed="${on ? 'true' : 'false'}"><span aria-hidden="true">${on ? '❤️' : '🤍'}</span><span class="sr-only">Favourite: ${r.title}</span></button>
  </form>`;
}

export function recipeCard(gid, r, back = `/family/g/${gid}`, face = () => ({})) {
  const f = face(r.added_by, r.added_by_name);
  const t = r.total_mins || (r.prep_mins || 0) + (r.cook_mins || 0);
  return html`<div class="cardwrap" id="r-${r.id}">
    ${heart(gid, r, back)}
    <a href="/family/g/${gid}/r/${r.id}" class="card">
      <div class="ph">
        ${r.photo_key ? html`<img src="/family/g/${gid}/r/${r.id}/photo" alt="" loading="lazy" decoding="async" />` : html`<span class="noimg">${r.title}</span>`}
        <span class="cat">${r.category}</span>
      </div>
      <h3>${r.title}</h3>
      <div class="meta">${avatar(r.added_by_name, f.picture, f.photo)}${r.added_by_name}${t ? html`<span>${mins(t)}</span>` : ''}</div>
    </a>
  </div>`;
}

// Search words must all appear somewhere in the title, description, ingredients, source, cuisine or tags.
export function matches(r, q) {
  const hay = [r.title, r.description, r.source_name, r.cuisine || '', r.category, r.added_by_name, ...json(r.tags), ...json(r.ingredients)].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// ---------- add from a link ----------

export async function getAdd(request, env, user, groupId, url, { values = {}, errors = [], dupe = null } = {}) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const base = `/family/g/${groupId}`;
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const typeMode = url?.searchParams.get('mode') === 'type' || values.mode === 'type';
  const shared = url?.searchParams.get('shared') === '1';
  if (url && !values.url && /^https?:\/\//i.test(url.searchParams.get('url') || '')) values = { ...values, url: url.searchParams.get('url').slice(0, 2000) };
  return famPage(env, user, me, {
    title: 'Add a recipe',
    active: 'add',
    status: errors.length ? 400 : 200,
    body: html`<div class="addpage"><div class="wrap">
      <div>
        <h1>Share a recipe with the family</h1>
        <p class="lead">Paste a link to a recipe online, or type in one of your own.</p>
        <nav class="addtabs" aria-label="How do you want to add it?">
          <a href="${base}/add" ${typeMode ? '' : raw('aria-current="page"')}>🔗 From a link</a>
          <a href="${base}/add?mode=type" ${typeMode ? raw('aria-current="page"') : ''}>✏️ Type it in</a>
        </nav>
        ${typeMode ? typeForm(env, base, me, values, errors) : html`
        <p class="hint">We'll save the ingredients, method and photo, and credit the site it came from.${isChild(me) ? '' : html` <a href="${base}/phone">Add recipes straight from your phone</a>.`}</p>
        ${shared ? html`<div class="flash" role="status">${values.url ? 'Link added from your phone. Check it, then tap Add recipe.' : "We couldn't find a link in what you shared. Paste it in below."}</div>` : ''}
        ${dupe ? html`<div class="flash" role="status">You've already saved that one: <a href="${base}/r/${dupe.id}">${dupe.title}</a>.</div>` : ''}
        ${errorList(errors)}
        <form method="post" action="${base}/add" novalidate>
          <div class="field${err('url') ? ' has-error' : ''}">
            <label for="url">Recipe link</label>
            ${err('url') ? html`<p class="error" id="url-err">${err('url')}</p>` : ''}
            <div class="urlbox">
              <input id="url" name="url" type="url" inputmode="url" maxlength="2000" placeholder="https://www.bbc.co.uk/food/recipes/…" value="${values.url || ''}" required ${err('url') ? raw('aria-invalid="true" aria-describedby="url-err"') : ''} />
              <button class="btn btn-red" type="submit">Add recipe</button>
            </div>
          </div>
          <div class="field">
            <label for="category">Category</label>
            <select id="category" name="category">
              <option value="">Let us pick</option>
              ${catsOf(me).map((c) => html`<option ${c === values.category ? raw('selected') : ''}>${c}</option>`)}
            </select>
          </div>
          <div class="field">
            <label for="note">A note for the family <span class="opt">(optional)</span></label>
            <textarea id="note" name="note" maxlength="200" rows="2" placeholder="Kids love this one. Double the sauce!">${values.note || ''}</textarea>
          </div>
        </form>
        <p class="note">Adding takes a few seconds while we read the page.</p>`}
      </div>
    </div></div>`,
    head: typeMode ? raw('<script src="/family-add.js" defer></script>') : '',
  });
}

// ---------- type it in ----------

function typeForm(env, base, me, v, errors, opts = {}) {
  const editing = opts.recipe || null;
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const rows = v.rows?.length ? v.rows : [];
  const n = Math.min(MAX_ROWS, Math.max(START_ROWS, rows.length + (v.more ? MORE_ROWS : 0)));
  const row = (i) => {
    const r = rows[i] || {};
    return html`<div class="ingrow">
      <input name="amount_${i}" id="amount_${i}" inputmode="decimal" maxlength="12" value="${r.amount || ''}" ${i === 0 && !editing ? raw('placeholder="310"') : ''} aria-label="Amount, ingredient ${i + 1}" autocomplete="off" />
      <select name="unit_${i}" aria-label="Unit, ingredient ${i + 1}">${UNITS.map((u) => html`<option value="${u}" ${u === (r.unit || '') ? raw('selected') : ''}>${u || '–'}</option>`)}</select>
      <input name="item_${i}" id="item_${i}" maxlength="300" value="${r.item || ''}" ${i === 0 && !editing ? raw('placeholder="plain flour"') : ''} aria-label="Ingredient ${i + 1}" autocomplete="off" />
    </div>`;
  };
  const num = (id, label, hint, value, required = false) => html`<div class="field${err(id) ? ' has-error' : ''}">
    <label for="${id}">${label}${required ? '' : raw(' <span class="opt">(minutes, optional)</span>')}</label>
    ${err(id) ? html`<p class="error" id="${id}-err">${err(id)}</p>` : ''}
    <input id="${id}" name="${id}" type="number" inputmode="numeric" min="1" max="${required ? 200 : 1000}" value="${value ?? ''}" ${hint ? html`placeholder="${hint}"` : ''} ${err(id) ? raw(`aria-invalid="true" aria-describedby="${id}-err"`) : ''} />
  </div>`;
  return html`${editing ? '' : html`<p class="hint">Got a recipe from a book, a card or your head? Type it in here. Amounts in the boxes below can be scaled up or down later.</p>`}
    ${errorList(errors)}
    <form method="post" action="${opts.action || `${base}/add`}" enctype="multipart/form-data" novalidate id="typeform">
      <input type="hidden" name="mode" value="type" />
      <input type="hidden" name="rows" value="${n}" />
      <div class="field${err('title') ? ' has-error' : ''}">
        <label for="title">Recipe name</label>
        ${err('title') ? html`<p class="error" id="title-err">${err('title')}</p>` : ''}
        <input id="title" name="title" maxlength="120" value="${v.title || ''}" placeholder="Nana's Victoria sponge" autocomplete="off" ${err('title') ? raw('aria-invalid="true" aria-describedby="title-err"') : ''} />
      </div>
      <div class="row3">
        <div class="field">
          <label for="t-category">Category</label>
          <select id="t-category" name="category">${catsOf(me).map((c) => html`<option ${c === v.category ? raw('selected') : ''}>${c}</option>`)}</select>
        </div>
        ${num('serves', 'Serves', '', v.serves ?? 4, true)}
      </div>
      <div class="row3">
        ${num('prep', 'Prep time', '20', v.prep)}
        ${num('cook', 'Cooking time', '30', v.cook)}
      </div>
      <fieldset class="field ingfield${err('ingredients') ? ' has-error' : ''}" id="ingredients">
        <legend>Ingredients</legend>
        <p class="hint">Amount, unit, then the ingredient. Leave the amount blank for things like "salt, to taste". Start a line with # for a heading, like "# For the icing".</p>
        ${err('ingredients') ? html`<p class="error">${err('ingredients')}</p>` : ''}
        <div class="inghead" aria-hidden="true"><span>Amount</span><span>Unit</span><span>Ingredient</span></div>
        <div id="ingrows">${Array.from({ length: n }, (_, i) => row(i))}</div>
        ${n < MAX_ROWS ? html`<button class="btn btn-ghost btn-sm addrow" type="submit" name="action" value="more" formnovalidate>+ More ingredient rows</button>` : ''}
      </fieldset>
      <div class="field${err('steps') ? ' has-error' : ''}">
        <label for="steps">Steps</label>
        <p class="hint" id="steps-hint">One step per line. We'll number them for you.</p>
        ${err('steps') ? html`<p class="error" id="steps-err">${err('steps')}</p>` : ''}
        <textarea id="steps" name="steps" rows="8" maxlength="20000" aria-describedby="steps-hint${err('steps') ? ' steps-err' : ''}" placeholder="${'Preheat the oven to 180C/160C Fan/Gas 4.\nCream the butter and sugar until pale.\nBeat in the eggs, then fold in the flour.'}">${v.steps || ''}</textarea>
      </div>
      ${editing?.source_url ? html`<p class="source">Original recipe: <a href="${editing.source_url}" rel="noopener noreferrer" target="_blank">${editing.source_name}<span class="sr-only"> (opens in a new tab)</span></a>. The link and credit stay as they are.</p>` : html`<div class="field">
        <label for="from">Where's it from? <span class="opt">(optional)</span></label>
        <input id="from" name="from" maxlength="80" value="${v.from || ''}" placeholder="Nan's recipe book" />
      </div>`}
      <div class="field">
        <label for="t-note">A note for the family <span class="opt">(optional)</span></label>
        <textarea id="t-note" name="note" maxlength="200" rows="2" placeholder="Kids love these. Double the jam!">${v.note || ''}</textarea>
      </div>
      ${isUnder13(me) ? (editing?.photo_key ? html`<p class="label">Photo</p><img class="photopreview current" src="${base}/r/${editing.id}/photo" alt="The current photo" />` : '') : html`<div class="field${err('photo') ? ' has-error' : ''}">
        ${editing?.photo_key ? html`<p class="label">Photo</p>
        <img class="photopreview current" src="${base}/r/${editing.id}/photo" alt="The current photo" />
        <div class="check"><input type="checkbox" id="remove_photo" name="remove_photo" value="yes" ${v.remove_photo ? raw('checked') : ''} /><label for="remove_photo">Remove this photo</label></div>` : ''}
        <label for="photo">${editing?.photo_key ? 'Choose a different photo' : 'Photo'} <span class="opt">(optional)</span></label>
        <p class="hint" id="photo-hint">A JPG, PNG or WebP. We shrink it and remove location details before saving.${v.more || errors.length ? ' If you chose a photo before, choose it again.' : ''}</p>
        ${err('photo') ? html`<p class="error" id="photo-err">${err('photo')}</p>` : ''}
        <input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" data-shrink="1600" data-preview="photo-preview" aria-describedby="photo-hint${err('photo') ? ' photo-err' : ''}" />
        <img id="photo-preview" class="photopreview" alt="Your photo" hidden />
      </div>`}
      <div class="savebar">
        <button class="btn btn-red" type="submit" name="action" value="save">${editing ? 'Save changes' : 'Save recipe'}</button>
        ${editing ? html`<a class="btn btn-ghost" href="${base}/r/${editing.id}">Cancel</a>` : ''}
      </div>
    </form>`;
}

// Strip location and camera details from a JPEG or PNG (the page does this too, but not every browser runs it).
export function stripPhotoData(bytes) {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8) {
    const out = [b.subarray(0, 2)];
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1];
      if (marker === 0xda) { out.push(b.subarray(i)); break; } // start of image data: keep the rest
      const len = (b[i + 2] << 8) | b[i + 3];
      const seg = b.subarray(i, i + 2 + len);
      // APP1 (Exif/XMP), APP13 (IPTC) and comments can hold location, names and camera details.
      if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) out.push(seg);
      i += 2 + len;
    }
    const total = out.reduce((n, s) => n + s.length, 0);
    const res = new Uint8Array(total);
    let o = 0;
    for (const s of out) { res.set(s, o); o += s.length; }
    return res;
  }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const out = [b.subarray(0, 8)];
    let i = 8;
    while (i + 12 <= b.length) {
      const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      const chunk = b.subarray(i, i + 12 + len);
      if (!['eXIf', 'tEXt', 'iTXt', 'zTXt'].includes(type)) out.push(chunk);
      i += 12 + len;
      if (type === 'IEND') break;
    }
    const total = out.reduce((n, s) => n + s.length, 0);
    const res = new Uint8Array(total);
    let o = 0;
    for (const s of out) { res.set(s, o); o += s.length; }
    return res;
  }
  return b;
}

const photoKind = (b) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
    : b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? 'image/webp' : null);

function fieldFor(msg) {
  if (/name/i.test(msg) && !/ingredient/i.test(msg)) return 'title';
  if (/serves/i.test(msg)) return 'serves';
  if (/step/i.test(msg)) return 'steps';
  return 'ingredients';
}

function readTypeForm(form) {
  const n = Math.min(MAX_ROWS, Math.max(0, Number(form.get('rows')) || 0));
  const rows = [];
  for (let i = 0; i < n; i++) rows.push({ amount: cleanText(form.get(`amount_${i}`), 12), unit: String(form.get(`unit_${i}`) || ''), item: cleanText(form.get(`item_${i}`), 300) });
  return {
    mode: 'type', rows, title: cleanText(form.get('title'), 120), category: form.get('category'), serves: cleanText(form.get('serves'), 4),
    prep: cleanText(form.get('prep'), 5), cook: cleanText(form.get('cook'), 5), steps: String(form.get('steps') || '').slice(0, 20000),
    from: cleanText(form.get('from'), 80), note: cleanText(form.get('note'), 200), remove_photo: form.get('remove_photo') === 'yes',
  };
}

// Checks the typed form with the Lewis rules. Returns { recipe } or { errors }.
function checkTyped(values, me) {
  const built = buildManualRecipe({
    title: values.title, category: values.category, serves: values.serves, prepMins: values.prep, cookMins: values.cook,
    steps: values.steps, from: values.from, note: values.note,
    // Headings typed into an ingredient row ("# For the icing") have no amount.
    ingredients: values.rows.map((r) => (r.item.startsWith('#') && !r.amount ? { amount: '', unit: '', item: r.item } : r)),
  }, { categories: catsOf(me), addedBy: me.display_name, addedOn: '' });
  if (built.error) return { errors: [{ field: fieldFor(built.error), msg: built.error }] };
  const r = built.recipe;
  r.ingredients = r.ingredients.map((l) => l.replace(/^#\s*/, '# '));
  return { recipe: r };
}

// Reads and stores an uploaded photo. Returns {} (none chosen), { key, type } or { errors }.
async function savePhoto(env, groupId, recipeId, form, me = null) {
  if (isUnder13(me)) return {}; // under 13s can't upload photos
  return storeUpload(env, form.get('photo'), `g/${groupId}/${recipeId}`);
}

// Checks one uploaded photo and saves it to R2 as <keyBase>-<random>.<ext>, with location and camera details removed.
export async function storeUpload(env, file, keyBase, field = 'photo') {
  if (!file || typeof file !== 'object' || !file.size) return {};
  if (file.size > MAX_UPLOAD_BYTES) return { errors: [{ field, msg: 'That photo is too big (over 10 MB). Try a smaller one.' }] };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = photoKind(bytes);
  if (!type) return { errors: [{ field, msg: "That file isn't a photo we can use. Try a JPG or PNG." }] };
  if (!env.PHOTOS) return {};
  // A fresh name each time, so browsers never show an old cached photo.
  const key = `${keyBase}-${randomId(4)}.${PHOTO_TYPES[type]}`;
  await env.PHOTOS.put(key, stripPhotoData(bytes), { httpMetadata: { contentType: type } });
  return { key, type };
}

async function postType(request, env, user, groupId, me, form) {
  const values = readTypeForm(form);
  if (form.get('action') === 'more') return getAdd(request, env, user, groupId, null, { values: { ...values, more: true } });
  const again = (errors) => getAdd(request, env, user, groupId, null, { values, errors });
  const checked = checkTyped(values, me);
  if (checked.errors) return again(checked.errors);
  const r = checked.recipe;

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes WHERE group_id = ?').bind(groupId).first();
  if (count.n >= MAX_RECIPES_PER_GROUP) return again([{ field: 'title', msg: `Your family has ${MAX_RECIPES_PER_GROUP} recipes, the most we hold for free. Contact us if you need more.` }]);

  const id = randomId(12);
  const photo = await savePhoto(env, groupId, id, form, me);
  if (photo.errors) return again(photo.errors);

  const t = now();
  await env.DB.prepare(
    `INSERT INTO recipes (id, group_id, title, description, category, tags, prep_mins, cook_mins, total_mins, serves, yield_text,
       ingredients, steps, source_name, photo_key, photo_type, note, added_by, added_by_name, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, groupId, r.title, r.category, r.prepMins ?? null, r.cookMins ?? null, r.totalMins ?? null, r.serves ?? null, r.yieldText ?? null,
    JSON.stringify(r.ingredients), JSON.stringify(r.steps), values.from || `${me.name} family recipe`, photo.key || null, photo.type || null, r.note || null,
    user.id, me.display_name, t, t).run();
  await audit(env, user.id, 'recipe.typed', groupId, { recipe: id });
  return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${id}?done=added`, 'Cache-Control': 'no-store' } });
}

// ---------- edit ----------
// The person who added a recipe, or an admin, can edit it (same rule as deleting).
const canChange = (me, user, r) => me.role === 'admin' || r.added_by === user.id;
// Children can edit their own recipes but never delete.
const canRemove = (me, user, r) => !isChild(me) && canChange(me, user, r);

function valuesFromRecipe(r, me) {
  const json2 = (x) => { try { return JSON.parse(x); } catch { return []; } };
  const lines = json2(r.ingredients);
  const rows = lines.map((l) => (String(l).startsWith('# ') ? { amount: '', unit: '', item: l } : splitIngredient(l)));
  const familyDefault = `${me.name} family recipe`;
  return {
    mode: 'type', rows: [...rows, { amount: '', unit: '', item: '' }, { amount: '', unit: '', item: '' }],
    title: r.title, category: r.category, serves: r.serves ?? '', prep: r.prep_mins ?? '', cook: r.cook_mins ?? '',
    steps: json2(r.steps).join('\n'), from: r.source_url || r.source_name === familyDefault ? '' : r.source_name, note: r.note || '',
  };
}

export async function getEdit(request, env, user, groupId, recipeId, { values = null, errors = [] } = {}) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const r = await getRecipe(env, groupId, recipeId);
  if (!r) return null;
  const base = `/family/g/${groupId}`;
  if (!canChange(me, user, r)) return new Response(null, { status: 303, headers: { Location: `${base}/r/${recipeId}` } });
  const v = values || valuesFromRecipe(r, me);
  return famPage(env, user, me, {
    title: `Edit ${r.title}`,
    status: errors.length ? 400 : 200,
    head: raw('<script src="/family-add.js" defer></script>'),
    body: html`<div class="addpage"><div class="wrap"><div>
      <h1>Edit recipe</h1>
      <p class="lead">${r.title}. Changes show for everyone in the family as soon as you save.</p>
      ${typeForm(env, base, me, v, errors, { recipe: r, action: `${base}/r/${recipeId}/edit` })}
    </div></div></div>`,
  });
}

export async function postEdit(request, env, user, groupId, recipeId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const old = await getRecipe(env, groupId, recipeId);
  if (!old) return null;
  if (!canChange(me, user, old)) return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${recipeId}` } });
  const values = readTypeForm(form);
  if (form.get('action') === 'more') return getEdit(request, env, user, groupId, recipeId, { values: { ...values, more: true } });
  const again = (errors) => getEdit(request, env, user, groupId, recipeId, { values, errors });
  const checked = checkTyped(values, me);
  if (checked.errors) return again(checked.errors);
  const r = checked.recipe;

  const photo = await savePhoto(env, groupId, recipeId, form, me);
  if (photo.errors) return again(photo.errors);
  let photoKey = old.photo_key, photoType = old.photo_type;
  if (photo.key || (values.remove_photo && !isUnder13(me))) { photoKey = photo.key || null; photoType = photo.type || null; }

  const sourceName = old.source_url ? old.source_name : values.from || `${me.name} family recipe`;
  await env.DB.prepare(
    `UPDATE recipes SET title = ?, category = ?, prep_mins = ?, cook_mins = ?, total_mins = ?, serves = ?, yield_text = ?,
       ingredients = ?, steps = ?, source_name = ?, photo_key = ?, photo_type = ?, note = ?, updated_at = ?
     WHERE id = ? AND group_id = ?`,
  ).bind(r.title, r.category, r.prepMins ?? null, r.cookMins ?? null, r.totalMins ?? (old.source_url ? old.total_mins : null), r.serves ?? null, r.yieldText ?? null,
    JSON.stringify(r.ingredients), JSON.stringify(r.steps), sourceName, photoKey, photoType, r.note || null, now(), recipeId, groupId).run();
  if (old.photo_key && old.photo_key !== photoKey && env.PHOTOS) await env.PHOTOS.delete(old.photo_key).catch(() => {});
  await audit(env, user.id, 'recipe.edited', groupId, { recipe: recipeId });
  return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${recipeId}?done=edited`, 'Cache-Control': 'no-store' } });
}

// Refuse links that point at ourselves or at bare IP addresses / local names.
export function badHost(u) {
  const h = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol)) return true;
  if (u.username || u.password) return true;
  if (h === 'localhost' || !h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith('[')) return true;
  if (h === 'rootsandpantry.co.uk' || h.endsWith('.rootsandpantry.co.uk')) return true;
  return false;
}

async function readLimited(res, max) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > max) return null;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

async function logFailure(env, pageUrl, problem) {
  try {
    await env.DB.prepare('INSERT INTO import_failures (host, url, problem, created_at) VALUES (?, ?, ?, ?)')
      .bind(new URL(pageUrl).hostname.replace(/^www\./, ''), pageUrl.slice(0, 500), problem, now()).run();
  } catch { /* never block the reply */ }
}

export async function postAdd(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (form.get('mode') === 'type') return postType(request, env, user, groupId, me, form);
  const values = { url: cleanText(form.get('url'), 2000), category: catsOf(me).includes(form.get('category')) ? form.get('category') : '', note: cleanText(form.get('note'), 200) };
  const again = (msg) => getAdd(request, env, user, groupId, null, { values, errors: [{ field: 'url', msg }] });
  let u;
  try { u = new URL(values.url); } catch { return again("That doesn't look like a web link. Copy it from your browser's address bar, starting https://"); }
  if (badHost(u)) return again('Only links to recipe websites (https://…) can be added.');

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes WHERE group_id = ?').bind(groupId).first();
  if (count.n >= MAX_RECIPES_PER_GROUP) return again(`Your family has ${MAX_RECIPES_PER_GROUP} recipes, the most we hold for free. Contact us if you need more.`);
  const key = normaliseUrl(u.href);
  const dupe = await env.DB.prepare('SELECT id, title FROM recipes WHERE group_id = ? AND source_key = ?').bind(groupId, key).first();
  if (dupe) return getAdd(request, env, user, groupId, null, { values, dupe });
  if (!(await rateLimit(env, `recipe:import:${groupId}`, IMPORTS_PER_GROUP_PER_HOUR, 3600))) return again("You've added a lot of recipes this hour. Please try again a bit later.");

  let pageHtml;
  try {
    const res = await fetch(u.href, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en-GB,en;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      await logFailure(env, u.href, `Site refused (HTTP ${res.status})`);
      return again(`That site wouldn't let us in (it said ${res.status}). You'll be able to type it in instead soon.`);
    }
    const bytes = await readLimited(res, MAX_PAGE_BYTES);
    if (!bytes) { await logFailure(env, u.href, 'Page too big'); return again("That page is too big for us to read."); }
    pageHtml = new TextDecoder().decode(bytes);
  } catch {
    await logFailure(env, u.href, "Couldn't reach site");
    return again("We couldn't reach that site. Check the link and try again.");
  }

  const r = extractRecipe(pageHtml, u.href);
  if (!r || (!r.ingredients.length && !r.steps.length)) {
    await logFailure(env, u.href, 'No recipe found on page');
    return again("We couldn't find a recipe on that page. It might be an article or a video rather than a recipe. We've noted the site so we can teach the importer.");
  }
  const title = (r.title || 'Untitled recipe').slice(0, 150);
  const category = pickCategory({ title, ...r.raw }, catsOf(me), values.category);
  const tags = pickTags({ ...r, title }, r.raw);
  const id = randomId(12);

  // Photo: saved in our own bucket so it keeps working if the original site changes.
  let photoKey = null, photoType = null;
  if (r.imageUrl && env.PHOTOS) {
    try {
      const iu = new URL(r.imageUrl);
      if (!badHost(iu)) {
        const ir = await fetch(iu.href, { headers: { 'user-agent': UA, referer: u.href }, signal: AbortSignal.timeout(10000) });
        const type = (ir.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (ir.ok && PHOTO_TYPES[type]) {
          const bytes = await readLimited(ir, MAX_PHOTO_BYTES);
          if (bytes) {
            photoKey = `g/${groupId}/${id}.${PHOTO_TYPES[type]}`;
            photoType = type;
            await env.PHOTOS.put(photoKey, bytes, { httpMetadata: { contentType: type } });
          }
        }
      }
    } catch { photoKey = null; photoType = null; }
  }

  const t = now();
  const cut = (s, n) => (s ? String(s).slice(0, n) : null);
  try {
    await env.DB.prepare(
      `INSERT INTO recipes (id, group_id, title, description, category, tags, cuisine, prep_mins, cook_mins, total_mins, serves, yield_text,
         ingredients, steps, source_name, source_url, source_key, author, photo_key, photo_type, note, added_by, added_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, groupId, title, cut(r.description, 300) || '', category, JSON.stringify(tags), cut(r.cuisine, 60),
      r.prepMins ?? null, r.cookMins ?? null, r.totalMins ?? null, r.serves ?? null, cut(r.yieldText, 60),
      JSON.stringify(r.ingredients.slice(0, 150).map((x) => String(x).slice(0, 300))), JSON.stringify(r.steps.slice(0, 100).map((x) => String(x).slice(0, 2000))),
      cut(r.source?.name, 80) || u.hostname, u.href.slice(0, 2000), key, cut(r.author, 100), photoKey, photoType, values.note || null,
      user.id, me.display_name, t, t).run();
  } catch (e) {
    if (photoKey) await env.PHOTOS.delete(photoKey).catch(() => {});
    if (String(e).includes('UNIQUE')) {
      const d = await env.DB.prepare('SELECT id, title FROM recipes WHERE group_id = ? AND source_key = ?').bind(groupId, key).first();
      return getAdd(request, env, user, groupId, null, { values, dupe: d });
    }
    throw e;
  }
  await audit(env, user.id, 'recipe.added', groupId, { recipe: id });
  return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${id}?done=added`, 'Cache-Control': 'no-store' } });
}

// ---------- the recipe page ----------

export async function recipePage(request, env, user, groupId, recipeId, url) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const r = await getRecipe(env, groupId, recipeId);
  if (!r) return null;
  const base = `/family/g/${groupId}`;
  const [fav, local] = await Promise.all([
    env.DB.prepare('SELECT 1 FROM favourites WHERE user_id = ? AND recipe_id = ?').bind(user.id, recipeId).first(),
    dealsForFamily(env, groupId, null, me),
  ]);
  const ingredients = json(r.ingredients), steps = json(r.steps), tags = json(r.tags);
  const isHead = (s) => typeof s === 'string' && s.startsWith('# ');
  const canEdit = canChange(me, user, r);
  const canDelete = canRemove(me, user, r);
  const facts = [
    ['Prep', mins(r.prep_mins)],
    ['Cook', mins(r.cook_mins)],
    ['Total', !r.prep_mins && !r.cook_mins ? mins(r.total_mins) : ''],
    ['Serves', r.serves ? String(r.serves) : r.yield_text || ''],
  ].filter(([, v]) => v);
  const done = url?.searchParams.get('done') || '';
  const listed = done.match(/^listed-(\d+)$/);
  const flash = listed
    ? html`${listed[1]} ${listed[1] === '1' ? 'ingredient' : 'ingredients'} added to the <a href="${base}/list">shopping list</a>.`
    : { added: 'Saved to the recipe book. Everyone in the family can see it now.', edited: 'Changes saved.', listfull: `The shopping list is full. Clear some ticked items first.` }[done];
  return famPage(env, user, me, {
    title: r.title,
    head: raw('<script type="module" src="/family-recipe.js"></script>'),
    body: html`<div class="wrap">
      ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <div class="rhead">
        ${r.photo_key
          ? html`<div class="big"><img src="${base}/r/${r.id}/photo" alt="${r.title}" /></div>`
          : html`<figure class="snap big"><div class="blank"><span class="noimgbig">${r.title}</span></div><figcaption>${r.added_by_name}'s pick</figcaption></figure>`}
        <div>
          <div class="crumbs"><a href="${base}">All recipes</a> / <a href="${base}?c=${encodeURIComponent(r.category)}#all">${r.category}</a></div>
          <h1>${r.title}</h1>
          ${r.description ? html`<p class="desc">${r.description}</p>` : ''}
          <div class="addedby">
            ${((f) => avatar(r.added_by_name, f.picture, f.photo))((await facesFor(env, groupId))(r.added_by, r.added_by_name))}
            <p>Added by <b>${r.added_by_name}</b> on ${fmtDate(r.created_at)}${r.note ? html`<span class="rnote">“${r.note}”</span>` : ''}</p>
          </div>
          ${facts.length ? html`<dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd ${k === 'Serves' && r.serves ? raw('id="servesfact"') : ''}>${v}</dd></div>`)}</dl>` : ''}
          <p class="source">${r.source_url ? html`Original recipe: <a href="${r.source_url}" rel="noopener noreferrer" target="_blank">${r.source_name}<span class="sr-only"> (opens in a new tab)</span></a>` : html`From: ${r.source_name}`}</p>
          <div class="rtags">
            <a href="${base}?c=${encodeURIComponent(r.category)}#all">${r.category}</a>
            ${r.cuisine ? html`<a href="${base}?q=${encodeURIComponent(r.cuisine)}#all">${r.cuisine}</a>` : ''}
            ${tags.map((t) => html`<a href="${base}?q=${encodeURIComponent(t)}#all">${t}</a>`)}
          </div>
        </div>
      </div>

      <div class="rbody">
        <div class="side">
          <section class="ingredients" aria-labelledby="ing-h">
            <h2 id="ing-h">Ingredients</h2>
            ${r.serves ? html`<p class="servesline" id="servesstatic">Serves ${r.serves}</p>
            <div class="scaler" id="scaler" hidden>
              <span id="serves-label">Serves</span>
              <button type="button" id="minus" aria-label="Fewer servings">−</button>
              <output id="serves" data-base="${r.serves}" aria-labelledby="serves-label" aria-live="polite" tabindex="-1">${r.serves}</output>
              <button type="button" id="plus" aria-label="More servings">+</button>
            </div>
            <p class="scalenote" id="scalenote" hidden>Amounts changed from the original ${r.serves}. <button type="button" class="linkbtn" id="scalereset">Back to ${r.serves}</button></p>` : ''}
            <ul>${ingredients.map((i, n) => isHead(i)
              ? html`<li class="head">${i.slice(2)}</li>`
              : html`<li><label><input type="checkbox" id="ing-${n}" /><span data-ing>${i}</span></label>${(() => { const d = matchDeal(i, local.deals); return d ? dealTag(groupId, d) : ''; })()}</li>`)}</ul>
            ${(() => {
              const n = new Set(ingredients.map((i) => matchDeal(i, local.deals)?.p.id).filter(Boolean)).size;
              return n ? html`<p class="dealnote">🏷️ ${n} local ${n === 1 ? 'producer has a deal' : 'producers have deals'} on this recipe. <a href="${base}/deals">See local deals</a></p>` : '';
            })()}
          </section>
        </div>
        <div class="method">
          <div class="tools">
            <form method="post" action="${base}/r/${r.id}/fav" class="favform" data-fav>
              <input type="hidden" name="back" value="${base}/r/${r.id}" />
              <button type="submit" class="btn btn-ghost btn-fav" aria-pressed="${fav ? 'true' : 'false'}"><span aria-hidden="true" data-icon>${fav ? '❤️' : '🤍'}</span> <span data-label>${fav ? 'In your favourites' : 'Add to favourites'}</span></button>
            </form>
            <form method="post" action="${base}/r/${r.id}/list" class="favform">
              <input type="hidden" name="serves" id="listserves" value="${r.serves || ''}" />
              <button type="submit" class="btn btn-red"><span aria-hidden="true">🛒</span> Add to shopping list</button>
            </form>
            <button type="button" class="btn btn-ghost" id="wake" aria-pressed="false" hidden>Keep screen on</button>
            ${r.source_url ? html`<a class="btn btn-ghost" href="${r.source_url}" rel="noopener noreferrer" target="_blank">Open original<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
            ${canEdit ? html`<a class="btn btn-ghost" href="${base}/r/${r.id}/edit">Edit</a>` : ''}
            ${canDelete ? html`<details class="delconfirm">
              <summary class="btn btn-ghost btn-del">Delete</summary>
              <div class="delbox">
                <p><b>Are you sure?</b> This deletes ${r.title} from the recipe book for everyone, with its photo.</p>
                <form method="post" action="${base}/r/${r.id}/delete"><button class="btn btn-red" type="submit">Yes, delete it</button></form>
              </div>
            </details>` : ''}
          </div>
          <h2>Method</h2>
          ${r.serves ? html`<p class="scalenote" id="methodnote" hidden>Amounts in the method are for the original ${r.serves}. Use the ingredients list for your amounts.</p>` : ''}
          <ol>${steps.map((s) => isHead(s) ? html`<li class="head">${s.slice(2)}</li>` : html`<li><div><p>${s}</p></div></li>`)}</ol>
          ${r.source_url
            ? html`<p class="credit">This recipe was saved from <b>${r.source_name}</b>${r.author ? html` (by ${r.author})` : ''} for our family's own use. All credit to the original author.</p>`
            : html`<p class="credit">Typed in by <b>${r.added_by_name}</b>.</p>`}
        </div>
      </div>
    </div>`,
  });
}

export async function postDeleteRecipe(request, env, user, groupId, recipeId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const r = await getRecipe(env, groupId, recipeId);
  if (!r) return null;
  if (!canRemove(me, user, r)) return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${recipeId}` } });
  await env.DB.prepare('DELETE FROM recipes WHERE id = ?').bind(recipeId).run();
  if (r.photo_key && env.PHOTOS) await env.PHOTOS.delete(r.photo_key).catch(() => {});
  await audit(env, user.id, 'recipe.deleted', groupId, { recipe: recipeId });
  return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}?done=deleted`, 'Cache-Control': 'no-store' } });
}

// Sends a stored photo: private to the family, never cached by shared caches.
export async function sendPhoto(env, key, type) {
  if (!key || !env.PHOTOS) return null;
  const obj = await env.PHOTOS.get(key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      'Content-Type': PHOTO_TYPES[type] ? type : 'application/octet-stream',
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

// Photos are private to the family: served only to members, never cached by shared caches.
export async function recipePhoto(request, env, user, groupId, recipeId) {
  const me = await membership(env, groupId, user.id);
  if (!me || !env.PHOTOS) return null;
  const r = await env.DB.prepare('SELECT photo_key, photo_type FROM recipes WHERE id = ? AND group_id = ?').bind(recipeId, groupId).first();
  if (!r?.photo_key) return null;
  const obj = await env.PHOTOS.get(r.photo_key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      'Content-Type': PHOTO_TYPES[r.photo_type] ? r.photo_type : 'application/octet-stream',
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

// Deleting a family group: remove its photos too (the rows go with the group).
export async function deleteGroupPhotos(env, groupId) {
  if (!env.PHOTOS) return;
  let cursor;
  do {
    const list = await env.PHOTOS.list({ prefix: `g/${groupId}/`, cursor });
    if (list.objects.length) await env.PHOTOS.delete(list.objects.map((o) => o.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}

// ---------- favourites ----------

const safeBack = (gid, v) => {
  const b = String(v || '');
  const base = `/family/g/${gid}`;
  return (b === base || b.startsWith(`${base}/`) || b.startsWith(`${base}?`)) && !/[\s#]|\/\//.test(b) && b.length < 300 ? b : base;
};

// Toggle a heart. Returns JSON for family-fav.js, or sends the page back to where it was.
export async function postFav(request, env, user, groupId, recipeId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const r = await env.DB.prepare('SELECT id FROM recipes WHERE id = ? AND group_id = ?').bind(recipeId, groupId).first();
  if (!r) return null;
  const had = await env.DB.prepare('SELECT 1 FROM favourites WHERE user_id = ? AND recipe_id = ?').bind(user.id, recipeId).first();
  if (had) await env.DB.prepare('DELETE FROM favourites WHERE user_id = ? AND recipe_id = ?').bind(user.id, recipeId).run();
  else await env.DB.prepare('INSERT OR IGNORE INTO favourites (user_id, recipe_id, created_at) VALUES (?, ?, ?)').bind(user.id, recipeId, now()).run();
  if ((request.headers.get('Accept') || '').includes('application/json')) {
    return new Response(JSON.stringify({ fav: !had }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  const back = safeBack(groupId, form.get('back'));
  return new Response(null, { status: 303, headers: { Location: back.includes('/r/') ? back : `${back}#r-${recipeId}`, 'Cache-Control': 'no-store' } });
}

export async function favouritesPage(request, env, user, groupId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const [all, face] = await Promise.all([recipesFor(env, groupId, user.id), facesFor(env, groupId)]);
  const favs = all.filter((r) => r.fav_at).sort((a, b) => b.fav_at - a.fav_at);
  const base = `/family/g/${groupId}`;
  return famPage(env, user, me, {
    title: 'Favourites',
    active: 'favs',
    body: html`<section class="block herbs-1 herbs-page"><div class="wrap">
      <h1 class="pageh1">Your favourites</h1>
      <p class="sub">${favs.length ? `${favs.length} ${favs.length === 1 ? 'recipe' : 'recipes'} you've hearted, newest first. Only you see your favourites.` : 'Only you see your favourites.'}</p>
      ${favs.length
        ? html`<div class="grid">${favs.map((r) => recipeCard(groupId, r, `${base}/favourites`, face))}</div>`
        : html`<div class="empty">
            <p>Nothing here yet. Tap the 🤍 on any recipe to keep your go-to dinners one tap away.</p>
            <a class="btn btn-red" href="${base}">Browse our recipes</a>
          </div>`}
    </div></section>`,
  });
}
