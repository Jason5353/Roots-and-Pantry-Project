// Totals for producers: how many families saw each exclusive deal, opened its code, showed it at the till
// or went to the producer's shop from it. Each family counts at most once a day per deal and event.
// The once-a-day check uses a scrambled key in rate_limits (deleted after 24 hours), so no family is
// ever linked to a producer in what we keep.
import { html, sha256 } from './util.js';
import { todayUK } from './producer.js';

export const EVENTS = { seen: 'Shown to families', code: 'Codes opened', till: 'Shown at the till', shop: 'Visits to your shop' };
// Offers and specials have no code: we count when families see them and when they tap through to read them.
export const OFFER_EVENTS = { seen: 'Shown to families', open: 'Tapped to read more' };

const onceKey = async (groupId, dealId, event, day) => `st:${(await sha256(`${groupId}|${dealId}|${event}|${day}`)).slice(0, 32)}`;

// Count one event for several deals at once (one query each for the checks, one for the totals).
export async function countEvent(env, groupId, deals, event) {
  if (!(EVENTS[event] || OFFER_EVENTS[event]) || !deals?.length) return;
  const day = todayUK();
  const t = Math.floor(Date.now() / 1000);
  const keys = await Promise.all(deals.map((d) => onceKey(groupId, d.id, event, day)));
  const marks = keys.map(() => '?').join(',');
  const seen = new Set((await env.DB.prepare(`SELECT key FROM rate_limits WHERE key IN (${marks}) AND window_start > ?`).bind(...keys, t - 86400).all()).results.map((r) => r.key));
  const fresh = deals.filter((d, i) => !seen.has(keys[i]));
  if (!fresh.length) return;
  const freshKeys = keys.filter((k) => !seen.has(k));
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO rate_limits (key, count, window_start) VALUES ${freshKeys.map(() => '(?, 1, ?)').join(',')}
      ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`).bind(...freshKeys.flatMap((k) => [k, t])),
    env.DB.prepare(`INSERT INTO deal_stats (day, producer_id, deal_id, event, n) VALUES ${fresh.map(() => '(?, ?, ?, ?, 1)').join(',')}
      ON CONFLICT(day, deal_id, event) DO UPDATE SET n = n + 1`).bind(...fresh.flatMap((d) => [day, d.producer_id, d.id, event])),
  ]);
}

// The producer dashboard panel: last 30 days and all time, per deal.
export async function statsPanel(env, producerId, deals) {
  const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const rows = (await env.DB.prepare(
    'SELECT deal_id, event, SUM(n) AS total, SUM(CASE WHEN day >= ? THEN n ELSE 0 END) AS recent FROM deal_stats WHERE producer_id = ? GROUP BY deal_id, event',
  ).bind(since, producerId).all()).results;
  const get = (id, ev, k) => rows.find((r) => r.deal_id === id && r.event === ev)?.[k] || 0;
  const shown = deals.filter((d) => rows.some((r) => r.deal_id === d.id));
  const sum = (ev, k) => rows.filter((r) => r.event === ev).reduce((a, r) => a + r[k], 0);
  return html`<section class="panel" aria-labelledby="stats-h">
    <h2 id="stats-h">How families used your deals</h2>
    ${shown.length ? html`
      <div class="statgrid">${Object.entries(EVENTS).map(([ev, label]) => html`<div class="stat"><span class="n">${sum(ev, 'recent')}</span><span class="l">${label}</span><span class="t">last 30 days · ${sum(ev, 'total')} in all</span></div>`)}</div>
      <div class="tablewrap" tabindex="0" role="region" aria-label="Figures for each deal"><table class="stats">
        <caption class="sr-only">Each deal, last 30 days (all time in brackets)</caption>
        <thead><tr><th scope="col">Deal</th>${Object.values(EVENTS).map((l) => html`<th scope="col">${l}</th>`)}</tr></thead>
        <tbody>${shown.map((d) => html`<tr><th scope="row">${d.title}</th>${Object.keys(EVENTS).map((ev) => html`<td>${get(d.id, ev, 'recent')} <span class="muted">(${get(d.id, ev, 'total')})</span></td>`)}</tr>`)}</tbody>
      </table></div>` : html`<p>No figures yet. They appear here once families near you start seeing your deals.</p>`}
    <p class="note">Last 30 days, with all-time totals in brackets. Each family counts once a day per deal. These are totals only: we never tell you who saw or used a deal. "Codes opened" and "Visits to your shop" are counted when families tap them in the app, so the real number of sales may be different.</p>
  </section>`;
}

// The same panel for offers and specials (stored in deal_stats under the offer's id).
export async function offerStatsPanel(env, producerId, offers) {
  if (!offers.length) return '';
  const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const ids = offers.map((o) => o.id);
  const rows = (await env.DB.prepare(
    `SELECT deal_id, event, SUM(n) AS total, SUM(CASE WHEN day >= ? THEN n ELSE 0 END) AS recent FROM deal_stats
     WHERE producer_id = ? AND deal_id IN (${ids.map(() => '?').join(',')}) GROUP BY deal_id, event`,
  ).bind(since, producerId, ...ids).all()).results;
  const get = (id, ev, k) => rows.find((r) => r.deal_id === id && r.event === ev)?.[k] || 0;
  const shown = offers.filter((o) => rows.some((r) => r.deal_id === o.id));
  if (!shown.length) return html`<p class="note">Figures for your offers appear here once families near you start seeing them.</p>`;
  return html`<h3 class="statsh">How families used your offers</h3>
    <div class="tablewrap" tabindex="0" role="region" aria-label="Figures for each offer"><table class="stats">
      <caption class="sr-only">Each offer, last 30 days (all time in brackets)</caption>
      <thead><tr><th scope="col">Offer</th>${Object.values(OFFER_EVENTS).map((l) => html`<th scope="col">${l}</th>`)}</tr></thead>
      <tbody>${shown.map((o) => html`<tr><th scope="row">${o.title}</th>${Object.keys(OFFER_EVENTS).map((ev) => html`<td>${get(o.id, ev, 'recent')} <span class="muted">(${get(o.id, ev, 'total')})</span></td>`)}</tr>`)}</tbody>
    </table></div>
    <p class="note">Last 30 days, all time in brackets. Each family counts once a day per offer. Totals only: we never tell you who.</p>`;
}
