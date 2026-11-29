// Local deals for a family: live exclusive deals (with codes) and offers from approved producers
// near the family's postcode district, or further away if they deliver there. Matched to recipe
// ingredients and shopping-list items by the producer's product words.
import { html, raw } from './util.js';
import { famPage, membership } from './family.js';
import { todayUK, offerText, howText } from './producer.js';
import { countEvent } from './stats.js';
import { milesBetween, deliversTo, RADII, parseNear } from './directory.js';
import { isChild, isUnder13 } from './children.js';

const OFFER_KIND = { multibuy: 'Multibuy', preorder: 'Pre-order', seasonal: 'Seasonal' };

export async function familyArea(env, groupId) {
  const g = await env.DB.prepare(
    'SELECT g.area_district, g.area_miles, g.no_alcohol, d.lat, d.lng, d.town FROM family_groups g LEFT JOIN postcode_districts d ON d.outcode = g.area_district WHERE g.id = ?',
  ).bind(groupId).first();
  return g?.area_district && g.lat !== null ? g : g ? { ...g, lat: null } : null;
}

// Everything live for this family, nearest first. Each deal: { id, producer…, miles, words: [] }.
// viewer: the family member looking. Under 13s get no deals; under 18s get no alcohol deals.
export async function dealsForFamily(env, groupId, area = null, viewer = null) {
  if (isUnder13(viewer)) return { area: null, deals: [], offers: [] };
  area = area || (await familyArea(env, groupId));
  if (!area || area.lat === null) return { area, deals: [], offers: [] };
  const today = todayUK();
  const producers = await env.DB.prepare(
    `SELECT p.id, p.slug, p.business_name, p.district, p.delivery_reach, p.delivery_miles, p.shop_address, p.market_days, d.lat, d.lng, d.town
     FROM producers p JOIN postcode_districts d ON d.outcode = p.district WHERE p.status = 'approved'`,
  ).all().then((r) => r.results);
  const reach = new Map();
  for (const p of producers) {
    const miles = milesBetween(area, p);
    const near = miles <= area.area_miles;
    const delivers = deliversTo(p, miles);
    if (near || delivers) reach.set(p.id, { ...p, miles, near, delivers });
  }
  if (!reach.size) return { area, deals: [], offers: [] };
  const ids = [...reach.keys()];
  const marks = ids.map(() => '?').join(',');
  const live = `status = 'active' AND starts_on <= ? AND ends_on >= ? AND producer_id IN (${marks})${area.no_alcohol || isChild(viewer) ? ' AND alcohol = 0' : ''}`;
  const [deals, offers] = await Promise.all([
    env.DB.prepare(`SELECT * FROM deals WHERE ${live}`).bind(today, today, ...ids).all().then((r) => r.results),
    env.DB.prepare(`SELECT * FROM offers WHERE ${live}`).bind(today, today, ...ids).all().then((r) => r.results),
  ]);
  // In-person only deals need the family to be near; online deals also count when the producer delivers.
  const fits = (x) => { const p = reach.get(x.producer_id); return p.near || (x.how !== 'in_person' && p.delivers); };
  const withP = (x) => ({ ...x, p: reach.get(x.producer_id) });
  const byMiles = (a, b) => a.p.miles - b.p.miles || a.ends_on.localeCompare(b.ends_on);
  return {
    area,
    deals: deals.filter(fits).map(withP).map((d) => ({ ...d, words: productWords(d.products) })).sort(byMiles),
    offers: offers.filter(fits).map(withP).sort(byMiles),
  };
}

export function productWords(products) {
  return String(products || '').toLowerCase().split(/[,;\n]+/).map((w) => w.trim().replace(/\s+/g, ' ')).filter((w) => w.length >= 3);
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The first deal whose product words appear in this ingredient or list item ("cheese" matches "mature cheddar cheese").
export function matchDeal(text, deals) {
  const t = ` ${String(text).toLowerCase()} `;
  for (const d of deals) {
    for (const w of d.words) {
      // "sausages" should match "1 sausage", and "eggs" should match "1 egg".
      const forms = [...new Set([w, w.replace(/s$/, ''), w.replace(/es$/, '')])].filter((f) => f.length >= 3).map(escRe);
      if (new RegExp(`(^|[^a-z])(${forms.join('|')})(s|es)?([^a-z]|$)`).test(t)) return d;
    }
  }
  return null;
}

const distance = (m) => (m < 1 ? 'under a mile away' : `${Math.round(m)} ${Math.round(m) === 1 ? 'mile' : 'miles'} away`);
const ends = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(`${d}T12:00:00Z`));

// The small green tag beside an ingredient or list item.
export const dealTag = (gid, d) => html`<a class="dealtag" href="/family/g/${gid}/deals#d-${d.id}"><span aria-hidden="true">🏷️</span> ${offerText(d)} · ${d.p.business_name}<span class="sr-only"> (local deal)</span></a>`;

function dealCard(gid, d, uses = []) {
  const p = d.p;
  return html`<article class="deal" id="d-${d.id}" aria-labelledby="dh-${d.id}">
    <div class="top">
      <div><h3 id="dh-${d.id}">${p.business_name}</h3><p class="where">${p.town || p.district} · ${p.near ? distance(p.miles) : 'delivers to you'}</p></div>
    </div>
    <p class="offer">${offerText(d)}</p>
    <p class="dealwhat">${d.title}</p>
    <p class="dealmeta">${howText[d.how]} · until ${ends(d.ends_on)}${d.alcohol ? ' · 18+ only' : ''}</p>
    ${d.redemption === 'code' && d.code ? html`<details class="codebox" data-stat="/family/g/${gid}/deals/${d.id}/stat">
      <summary class="btn btn-ghost btn-sm">Show the code</summary>
      <p class="code">${d.code}</p>
      ${d.how !== 'online' ? html`<a class="btn btn-ghost btn-sm" href="/family/g/${gid}/deals/${d.id}/till">Show at the till</a>` : ''}
    </details>` : html`<p class="mention">Just mention Roots &amp; Pantry when you buy.</p>`}
    <div class="dealbtns">
      ${d.online_url && d.how !== 'in_person' ? html`<a class="btn btn-green btn-sm" href="/family/g/${gid}/deals/${d.id}/go" rel="noopener noreferrer" target="_blank">Shop now<span class="sr-only"> at ${p.business_name} (opens in a new tab)</span></a>` : ''}
      <a class="btn btn-ghost btn-sm" href="/p/${p.slug}">About ${p.business_name}</a>
    </div>
    ${d.small_print ? html`<p class="smallprint">${d.small_print}</p>` : ''}
    ${d.allergens ? html`<p class="smallprint">Allergens: ${d.allergens}. Always check the label.</p>` : ''}
    ${uses.length ? html`<p class="uses">In your recipes: ${uses.slice(0, 3).join(', ')}${uses.length > 3 ? ` and ${uses.length - 3} more` : ''}</p>` : ''}
  </article>`;
}

export async function dealsPage(request, env, user, groupId, url) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (isUnder13(me)) return null; // under 13s don't see deals
  const base = `/family/g/${groupId}`;
  const { area, deals, offers } = await dealsForFamily(env, groupId, null, me);
  const admin = me.role === 'admin';
  let body;
  if (!area?.area_district || area.lat === null) {
    body = html`<div class="callout"><p><b>Where are you?</b> Local deals depend on where your family lives.
      ${admin ? html`<a href="${base}/people#area-h">Set your area</a> (just the first half of your postcode, like TF1).` : 'Ask an admin in your family to set your area on the Family page.'}</p></div>`;
  } else {
    const recipes = await env.DB.prepare('SELECT title, ingredients FROM recipes WHERE group_id = ?').bind(groupId).all().then((r) => r.results);
    const usesFor = (d) => recipes.filter((r) => { try { return JSON.parse(r.ingredients).some((i) => matchDeal(i, [d])); } catch { return false; } }).map((r) => r.title);
    const place = area.town ? `${area.area_district} (${area.town})` : area.area_district;
    await countEvent(env, groupId, [...deals, ...offers], 'seen');
    body = html`<p class="sub">Exclusive codes from independent producers within ${area.area_miles} miles of ${place}, and those that deliver to you.${admin ? html` <a href="${base}/people#area-h">Change your area</a>.` : ''}</p>
      ${deals.length ? html`<div class="deals">${deals.map((d) => dealCard(groupId, d, usesFor(d)))}</div>` : html`<div class="callout"><p>No local deals near you yet. We're signing up producers county by county, starting in Shropshire. <a href="/producers?near=${area.area_district}">See producers near you</a>, or <a href="/contact">nominate one</a>.</p></div>`}
      ${offers.length ? html`<h2 class="offersh">Offers and specials</h2>
        <p class="sub">The producers' own offers, open to everyone. No code needed.</p>
        <ul class="offerlist">${offers.map((o) => html`<li>
          <p class="row-title"><b>${o.title}</b> <span class="tag">${OFFER_KIND[o.kind] || 'Offer'}</span></p>
          <p class="row-meta">${o.price} · <a href="/family/g/${groupId}/offers/${o.id}/go">${o.p.business_name}<span class="sr-only">: read about this offer</span></a> · ${o.p.near ? distance(o.p.miles) : 'delivers to you'} · ${o.kind === 'preorder' ? `order by ${ends(o.ends_on)}` : `until ${ends(o.ends_on)}`}</p>
        </li>`)}</ul>` : ''}
      <p class="note">Codes are used in the producer's own shop or at their stall. We never share your family's details with producers.</p>`;
  }
  return famPage(env, user, me, {
    title: 'Local deals',
    active: 'deals',
    body: html`<div class="wrap listpage dealspage">
      <span class="local"><span aria-hidden="true">📍</span> ${area?.area_district ? `Local to ${area.town || area.area_district}` : 'Local deals'}</span>
      <h1 class="pageh1">Deals from producers down the road</h1>
      ${body}
    </div>`,
  });
}

// A big, bright code to show the person at the till or stall.
export async function tillPage(request, env, user, groupId, dealId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const { deals } = await dealsForFamily(env, groupId, null, me);
  const d = deals.find((x) => x.id === dealId);
  if (!d || !d.code) return null;
  await countEvent(env, groupId, [d], 'till');
  return famPage(env, user, me, {
    title: `Code for ${d.p.business_name}`,
    active: 'deals',
    body: html`<div class="wrap till">
      <div class="deal tillcard">
        <h1 class="tillname">${d.p.business_name}</h1>
        <p class="tillsay">Show this at the till or stall</p>
        <p class="offer">${offerText(d)}</p>
        <p class="bigcode">${d.code}</p>
        <p class="tillwho">${d.title} · until ${ends(d.ends_on)} · Roots &amp; Pantry</p>
      </div>
      <p class="tillback"><a class="btn btn-ghost" href="/family/g/${groupId}/deals#d-${d.id}">Back to local deals</a></p>
    </div>`,
  });
}

// ---------- family setting: our area ----------

export function areaSettings(base, g, values = {}, error = '') {
  const district = values.area ?? g.area_district ?? '';
  const miles = Number(values.miles ?? g.area_miles ?? 15);
  return html`<section class="panel" aria-labelledby="area-h">
    <h2 id="area-h">Local deals</h2>
    <form method="post" action="${base}/area" novalidate>
      <div class="field${error ? ' has-error' : ''}">
        <label for="area">The first half of your postcode</label>
        <p class="hint" id="area-hint">Like TF1. We use it to find producers near you. A full postcode is cut down to this, and nothing more precise is kept.</p>
        ${error ? html`<p class="error" id="area-err">${error}</p>` : ''}
        <input id="area" name="area" maxlength="8" value="${district}" autocomplete="off" aria-describedby="area-hint${error ? ' area-err' : ''}" ${error ? raw('aria-invalid="true"') : ''} />
      </div>
      <div class="field">
        <label for="miles">How far would you travel?</label>
        <select id="miles" name="miles">${RADII.map((m) => html`<option value="${m}" ${m === miles ? raw('selected') : ''}>${m} miles</option>`)}</select>
      </div>
      <div class="check"><input type="checkbox" id="no_alcohol" name="no_alcohol" value="yes" ${g.no_alcohol ? raw('checked') : ''} /><label for="no_alcohol">No alcohol: hide deals on beer, wine and spirits for everyone in the family</label></div>
      <button class="btn btn-ghost" type="submit">Save</button>
    </form>
  </section>`;
}

// Returns null when saved, or an error message.
export async function saveArea(env, groupId, form) {
  const miles = Number(form.get('miles'));
  const noAlcohol = form.get('no_alcohol') === 'yes' ? 1 : 0;
  const raw = String(form.get('area') || '').trim();
  let district = null;
  if (raw) {
    const n = parseNear(raw);
    if (!n || n.invalid) return 'Enter the first half of a postcode, like TF1';
    const found = await env.DB.prepare('SELECT outcode FROM postcode_districts WHERE outcode = ?').bind(n.outcode).first();
    if (!found) return `We don't recognise ${n.outcode}. Check it, or try a district next to yours.`;
    district = n.outcode;
  }
  await env.DB.prepare('UPDATE family_groups SET area_district = ?, area_miles = ?, no_alcohol = ?, updated_at = ? WHERE id = ?')
    .bind(district, RADII.includes(miles) ? miles : 15, noAlcohol, Math.floor(Date.now() / 1000), groupId).run();
  return null;
}

// "Show the code" opened (sent by family-fav.js), counted for the producer's totals.
export async function postDealStat(env, user, groupId, dealId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const { deals } = await dealsForFamily(env, groupId, null, me);
  const d = deals.find((x) => x.id === dealId);
  if (d) await countEvent(env, groupId, [d], 'code');
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

// "Shop now": count the visit, then go to the producer's own shop.
export async function goToShop(env, user, groupId, dealId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const { deals } = await dealsForFamily(env, groupId, null, me);
  const d = deals.find((x) => x.id === dealId);
  if (!d?.online_url || !/^https?:\/\//i.test(d.online_url)) return null;
  await countEvent(env, groupId, [d], 'shop');
  return new Response(null, { status: 303, headers: { Location: d.online_url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

// A short row of local deals for the family home page (not for under 13s).
export async function homeDeals(env, groupId, me) {
  if (isUnder13(me)) return '';
  const base = `/family/g/${groupId}`;
  const { area, deals } = await dealsForFamily(env, groupId, null, me);
  if (!area?.area_district || area.lat === null) {
    return me.role === 'admin' ? html`<section class="block homedeals"><div class="wrap"><div class="callout"><p><b>Local deals:</b> <a href="${base}/people#area-h">set your area</a> to see exclusive deals from producers near you.</p></div></div></section>` : '';
  }
  if (!deals.length) return '';
  const shown = deals.slice(0, 3);
  await countEvent(env, groupId, shown, 'seen');
  return html`<section class="block homedeals herbs-3" aria-labelledby="hd-h">
    <div class="wrap">
      <div class="hdhead"><h2 id="hd-h">Local deals near you</h2><a class="btn btn-ghost btn-sm" href="${base}/deals">See all ${deals.length} deal${deals.length === 1 ? '' : 's'}</a></div>
      <ul class="hdlist">${shown.map((d) => html`<li><a href="${base}/deals#d-${d.id}">
        <span class="offer">${offerText(d)}</span>
        <span class="hdwhat">${d.title}</span>
        <span class="hdwho">${d.p.business_name} · ${d.p.near ? distance(d.p.miles) : 'delivers to you'}</span>
      </a></li>`)}</ul>
    </div>
  </section>`;
}

// An offer tapped: count it, then show it on the producer's page.
export async function goToOffer(env, user, groupId, offerId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const { offers } = await dealsForFamily(env, groupId, null, me);
  const o = offers.find((x) => x.id === offerId);
  if (!o) return null;
  await countEvent(env, groupId, [o], 'open');
  return new Response(null, { status: 303, headers: { Location: `/p/${o.p.slug}#offer-${o.id}`, 'Cache-Control': 'no-store' } });
}
