// The family's shared shopping list. Items come from recipes ("Add to shopping list") or are
// typed in. Every form works without JavaScript; family-fav.js saves ticks without reloading.
import { html, raw, now, randomId, clean } from './util.js';
import { audit } from './services.js';
import { famPage, membership } from './family.js';
import { scaleLine } from '../public/scale.js';
import { dealsForFamily, matchDeal, dealTag, dealCardHtml } from './localdeals.js';
import { countEvent } from './stats.js';
import { offerText } from './producer.js';

export const MAX_ITEMS = 300;
const json = (s) => { try { return JSON.parse(s); } catch { return []; } };
const back = (gid, done, anchor = '') => new Response(null, { status: 303, headers: { Location: `/family/g/${gid}/list${done ? `?done=${done}` : ''}${anchor}`, 'Cache-Control': 'no-store' } });
const wantsJson = (request) => (request.headers.get('Accept') || '').includes('application/json');
const jsonReply = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const listCount = (env, groupId) => env.DB.prepare('SELECT COUNT(*) AS n FROM list_items WHERE group_id = ? AND done = 0').bind(groupId).first().then((r) => r?.n || 0);

export async function listPage(request, env, user, groupId, url) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const [items, local] = await Promise.all([
    env.DB.prepare('SELECT * FROM list_items WHERE group_id = ? ORDER BY created_at, rowid').bind(groupId).all().then((r) => r.results),
    dealsForFamily(env, groupId, null, me),
  ]);
  const hits = new Map(); // producer deals that match things still to buy
  for (const i of items) {
    if (i.done) continue;
    const d = matchDeal(i.text, local.deals);
    if (d) { i.deal = d; if (!hits.has(d.id)) hits.set(d.id, { d, things: [] }); hits.get(d.id).things.push(i.text); }
  }
  if (hits.size) await countEvent(env, groupId, [...hits.values()].map((h) => h.d), 'seen');
  const base = `/family/g/${groupId}`;
  // Group by recipe; typed-in things go under "Extras".
  const groups = new Map();
  for (const i of items) {
    const key = i.recipe_title ? `r:${i.recipe_id || i.recipe_title}` : 'extras';
    if (!groups.has(key)) groups.set(key, { title: i.recipe_title || 'Extras', recipeId: i.recipe_id, by: new Set(), items: [] });
    const g = groups.get(key);
    g.by.add(i.added_by_name);
    g.items.push(i);
  }
  const ordered = [...groups.values()].sort((a, b) => (a.title === 'Extras') - (b.title === 'Extras'));
  const left = items.filter((i) => !i.done).length;
  const ticked = items.length - left;
  const flash = { added: 'Added to the list.', cleared: 'Ticked items cleared.', emptied: 'The list is empty.', full: `The list can hold ${MAX_ITEMS} items. Clear some ticked items first.` }[url?.searchParams.get('done')];
  const item = (i) => html`<li class="${i.done ? 'done' : ''}" id="i-${i.id}">
    <form method="post" action="${base}/list/${i.id}/tick" data-fav data-tick>
      <button type="submit" class="tick" aria-pressed="${i.done ? 'true' : 'false'}"><span class="box" aria-hidden="true"></span><span class="t">${i.text}</span></button>
    </form>
    ${i.done && i.done_by_name ? html`<span class="who">${i.done_by_name} got it</span>` : ''}
    ${i.deal ? html`<span class="itemdeal">${dealTag(groupId, i.deal)}</span>` : ''}
    <form method="post" action="${base}/list/${i.id}/remove" data-fav data-remove>
      <button type="submit" class="rm"><span aria-hidden="true">✕</span><span class="sr-only">Remove ${i.text}</span></button>
    </form>
  </li>`;
  return famPage(env, user, me, {
    title: 'Shopping list',
    active: 'list',
    body: html`<div class="herbs-2 herbs-page"><div class="wrap listpage${hits.size ? ' withdeals' : ''}">
      <h1 class="pageh1">Shopping list</h1>
      <p class="sub">Shared with the whole family. Whoever's at the shops can tick things off.${left ? ` ${left} to get.` : ''}</p>
      ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <div class="listgrid">
      <div class="listcol">
      <form method="post" action="${base}/list/add" class="addline">
        <label class="sr-only" for="newitem">Add something to the list</label>
        <input id="newitem" name="text" maxlength="120" placeholder="Add something, like eggs" autocomplete="off" ${url?.searchParams.get('done') === 'added' ? raw('autofocus') : ''} />
        <button class="btn btn-red" type="submit">Add</button>
      </form>
      <div class="listcard">
        ${ordered.length ? ordered.map((g) => html`<section aria-label="${g.title}">
          <h2>${g.title === 'Extras' ? '✏️' : '🍽️'} ${g.recipeId ? html`<a href="${base}/r/${g.recipeId}">${g.title}</a>` : g.title}</h2>
          <p class="sharedby">Added by ${[...g.by].join(', ')}</p>
          <ul>${g.items.map(item)}</ul>
        </section>`) : html`<p class="listempty">Nothing on the list. Open a recipe and tap “Add to shopping list”, or type something above.</p>`}
      </div>
      ${items.length ? html`<div class="listtools">
        ${ticked ? html`<form method="post" action="${base}/list/clear-done"><button class="btn btn-ghost btn-sm" type="submit">Clear ${ticked} ticked ${ticked === 1 ? 'item' : 'items'}</button></form>` : ''}
        <details class="delconfirm">
          <summary class="btn btn-ghost btn-sm">Empty the list</summary>
          <div class="delbox"><p><b>Are you sure?</b> This removes everything on the list for the whole family.</p>
            <form method="post" action="${base}/list/empty"><button class="btn btn-red btn-sm" type="submit">Yes, empty it</button></form></div>
        </details>
      </div>
      <p class="note">Ticks from others show when you reload the page.</p>` : ''}
      </div>
      ${hits.size ? html`<aside class="listdeals" aria-labelledby="ld-h">
        <span class="local"><span aria-hidden="true">📍</span> ${local.area?.town || local.area?.area_district || 'Near you'}</span>
        <h2 id="ld-h">Save on your list, buy local</h2>
        ${(() => { const n = new Set([...hits.values()].map(({ d }) => d.producer_id)).size; return html`<p class="sub">${n} independent ${n === 1 ? 'producer' : 'producers'} near you ${n === 1 ? 'has' : 'have'} offers on things you need.</p>`; })()}
        <div class="sidedeals">${[...hits.values()].map(({ d, things }) => dealCardHtml(groupId, d, { forItems: things }))}</div>
        <p class="note">Codes are used in the producer's own shop or at their stall. We never share your family's details with producers.</p>
      </aside>` : ''}
      </div>
    </div></div>`,
  });
}

export async function postAddItem(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const text = clean(form.get('text'), 120).replace(/\s+/g, ' ');
  if (!text) return back(groupId);
  if ((await env.DB.prepare('SELECT COUNT(*) AS n FROM list_items WHERE group_id = ?').bind(groupId).first()).n >= MAX_ITEMS) return back(groupId, 'full');
  const t = now();
  await env.DB.prepare('INSERT INTO list_items (id, group_id, text, added_by, added_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(randomId(), groupId, text, user.id, me.display_name, t, t).run();
  return back(groupId, 'added');
}

export async function postItemAction(request, env, user, groupId, itemId, action) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const i = await env.DB.prepare('SELECT id, done FROM list_items WHERE id = ? AND group_id = ?').bind(itemId, groupId).first();
  if (!i) return wantsJson(request) ? jsonReply({ removed: true }) : back(groupId);
  if (action === 'remove') {
    await env.DB.prepare('DELETE FROM list_items WHERE id = ?').bind(itemId).run();
    return wantsJson(request) ? jsonReply({ removed: true }) : back(groupId);
  }
  const done = i.done ? 0 : 1;
  await env.DB.prepare('UPDATE list_items SET done = ?, done_by_name = ?, updated_at = ? WHERE id = ?').bind(done, done ? me.display_name : null, now(), itemId).run();
  return wantsJson(request) ? jsonReply({ done: Boolean(done), by: done ? me.display_name : '' }) : back(groupId, '', `#i-${itemId}`);
}

export async function postClear(request, env, user, groupId, which) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (which === 'empty') await env.DB.prepare('DELETE FROM list_items WHERE group_id = ?').bind(groupId).run();
  else await env.DB.prepare('DELETE FROM list_items WHERE group_id = ? AND done = 1').bind(groupId).run();
  await audit(env, user.id, which === 'empty' ? 'list.emptied' : 'list.cleared', groupId);
  return back(groupId, which === 'empty' ? 'emptied' : 'cleared');
}

// "Add to shopping list" on a recipe: its ingredients (not the headings), at the serves chosen on the page.
// Adding the same recipe again replaces its unticked items, so changing the serves doesn't double up.
export async function postRecipeToList(request, env, user, groupId, recipeId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const r = await env.DB.prepare('SELECT id, title, serves, ingredients FROM recipes WHERE id = ? AND group_id = ?').bind(recipeId, groupId).first();
  if (!r) return null;
  const serves = Math.round(Number(form.get('serves')));
  const k = r.serves && serves >= 1 && serves <= 48 ? serves / r.serves : 1;
  const lines = json(r.ingredients).filter((l) => typeof l === 'string' && l.trim() && !l.startsWith('# ')).map((l) => scaleLine(l, k).slice(0, 200));
  const t = now();
  const existing = await env.DB.prepare('SELECT COUNT(*) AS n FROM list_items WHERE group_id = ? AND NOT (recipe_id = ? AND done = 0)').bind(groupId, recipeId).first();
  const go = (done) => new Response(null, { status: 303, headers: { Location: `/family/g/${groupId}/r/${recipeId}?done=${done}`, 'Cache-Control': 'no-store' } });
  if (existing.n + lines.length > MAX_ITEMS) return go('listfull');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM list_items WHERE group_id = ? AND recipe_id = ? AND done = 0').bind(groupId, recipeId),
    ...lines.map((text) => env.DB.prepare('INSERT INTO list_items (id, group_id, text, recipe_id, recipe_title, added_by, added_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(randomId(), groupId, text, recipeId, r.title, user.id, me.display_name, t, t)),
  ]);
  return go(`listed-${lines.length}`);
}
