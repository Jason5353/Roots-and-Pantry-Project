// Recipes in a family group: add from a link (importer copied from the Lewis family site),
// the recipe page, delete, the photo, and the cards on the family home.
// Photos go in the R2 bucket bound as PHOTOS (EU). Without the binding, recipes save without a photo.
import { html, raw, now, randomId, clean as cleanText } from './util.js';
import { errorList } from './layout.js';
import { rateLimit, audit } from './services.js';
import { famPage, membership, avatar } from './family.js';
import { extractRecipe, pickCategory, pickTags, normaliseUrl } from './importer/parse.js';

export const CATEGORIES = ['Dinners', 'Sunday roast & sides', 'Light bites & lunch', 'Breakfast & brunch', 'Baking & bread', 'Desserts & treats', 'Drinks'];
export const MAX_RECIPES_PER_GROUP = 250; // fair use, stated in the FAQ
const IMPORTS_PER_GROUP_PER_HOUR = 30;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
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

export const recipesFor = (env, groupId) => env.DB.prepare(
  `SELECT id, title, description, category, tags, cuisine, total_mins, prep_mins, cook_mins, ingredients, source_name, photo_key, added_by_name, created_at
   FROM recipes WHERE group_id = ? ORDER BY created_at DESC LIMIT ?`,
).bind(groupId, MAX_RECIPES_PER_GROUP + 50).all().then((r) => r.results);

const getRecipe = (env, groupId, id) => env.DB.prepare('SELECT * FROM recipes WHERE id = ? AND group_id = ?').bind(id, groupId).first();

// ---------- cards (home page) ----------

export function recipeCard(gid, r) {
  const t = r.total_mins || (r.prep_mins || 0) + (r.cook_mins || 0);
  return html`<div class="cardwrap">
    <a href="/family/g/${gid}/r/${r.id}" class="card">
      <div class="ph">
        ${r.photo_key ? html`<img src="/family/g/${gid}/r/${r.id}/photo" alt="" loading="lazy" decoding="async" />` : html`<span class="noimg">${r.title}</span>`}
        <span class="cat">${r.category}</span>
      </div>
      <h3>${r.title}</h3>
      <div class="meta">${avatar(r.added_by_name)}${r.added_by_name}${t ? html`<span>${mins(t)}</span>` : ''}</div>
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
  const typeMode = url?.searchParams.get('mode') === 'type';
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
        ${typeMode ? html`<div class="callout"><p><b>Coming next.</b> Typing in a recipe from a book, a card or your head will work here soon. For now, add recipes from a link.</p></div>` : html`
        <p class="hint">We'll save the ingredients, method and photo, and credit the site it came from.</p>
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
              ${CATEGORIES.map((c) => html`<option ${c === values.category ? raw('selected') : ''}>${c}</option>`)}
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
  });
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
  const values = { url: cleanText(form.get('url'), 2000), category: CATEGORIES.includes(form.get('category')) ? form.get('category') : '', note: cleanText(form.get('note'), 200) };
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
  const category = pickCategory({ title, ...r.raw }, CATEGORIES, values.category);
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
  const ingredients = json(r.ingredients), steps = json(r.steps), tags = json(r.tags);
  const isHead = (s) => typeof s === 'string' && s.startsWith('# ');
  const canDelete = me.role === 'admin' || r.added_by === user.id;
  const facts = [
    ['Prep', mins(r.prep_mins)],
    ['Cook', mins(r.cook_mins)],
    ['Total', !r.prep_mins && !r.cook_mins ? mins(r.total_mins) : ''],
    ['Serves', r.serves ? String(r.serves) : r.yield_text || ''],
  ].filter(([, v]) => v);
  const flash = { added: `Saved to the recipe book. Everyone in the family can see it now.` }[url?.searchParams.get('done')];
  return famPage(env, user, me, {
    title: r.title,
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
            ${avatar(r.added_by_name)}
            <p>Added by <b>${r.added_by_name}</b> on ${fmtDate(r.created_at)}${r.note ? html`<span class="rnote">“${r.note}”</span>` : ''}</p>
          </div>
          ${facts.length ? html`<dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>` : ''}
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
            ${r.serves ? html`<p class="servesline">Serves ${r.serves}</p>` : ''}
            <ul>${ingredients.map((i, n) => isHead(i)
              ? html`<li class="head">${i.slice(2)}</li>`
              : html`<li><label><input type="checkbox" id="ing-${n}" /><span>${i}</span></label></li>`)}</ul>
          </section>
        </div>
        <div class="method">
          <div class="tools">
            ${r.source_url ? html`<a class="btn btn-ghost" href="${r.source_url}" rel="noopener noreferrer" target="_blank">Open original<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
            ${canDelete ? html`<details class="delconfirm">
              <summary class="btn btn-ghost btn-del">Delete</summary>
              <div class="delbox">
                <p><b>Are you sure?</b> This deletes ${r.title} from the recipe book for everyone, with its photo.</p>
                <form method="post" action="${base}/r/${r.id}/delete"><button class="btn btn-red" type="submit">Yes, delete it</button></form>
              </div>
            </details>` : ''}
          </div>
          <h2>Method</h2>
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
  if (!(me.role === 'admin' || r.added_by === user.id)) return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${recipeId}` } });
  await env.DB.prepare('DELETE FROM recipes WHERE id = ?').bind(recipeId).run();
  if (r.photo_key && env.PHOTOS) await env.PHOTOS.delete(r.photo_key).catch(() => {});
  await audit(env, user.id, 'recipe.deleted', groupId, { recipe: recipeId });
  return new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}?done=deleted`, 'Cache-Control': 'no-store' } });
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
