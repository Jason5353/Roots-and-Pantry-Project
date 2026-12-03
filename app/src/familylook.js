// Making a family book their own (like the demo's "Make it yours"): personal photos, home page photos,
// the book's colour and its own categories. Photos live in R2 under g/<group>/ so deleting a group removes them.
import { html, raw, now, randomId, clean } from './util.js';
import { audit } from './services.js';
import { storeUpload, sendPhoto, CATEGORIES } from './recipes.js';

const back = (path) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } });

// ---------- colour ----------
// Each one keeps white text on buttons and big headings readable (WCAG AA).
export const COLOURS = {
  red: 'Tomato red', green: 'Basil green', blue: 'Blueberry blue', purple: 'Plum purple', orange: 'Marmalade orange', navy: 'Navy',
};
export const colourClass = (me) => (me?.colour && COLOURS[me.colour] && me.colour !== 'red' ? `fc-${me.colour}` : '');

export async function postColour(env, user, me, groupId, form) {
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  const c = String(form.get('colour') || '');
  if (COLOURS[c]) await env.DB.prepare('UPDATE family_groups SET colour = ?, updated_at = ? WHERE id = ?').bind(c, now(), groupId).run();
  return back(`/family/g/${groupId}/people?done=colour#fold-colour`);
}

// ---------- categories ----------
export const MAX_CATEGORIES = 20;
export function catsOf(me) {
  try {
    const list = JSON.parse(me?.categories || 'null');
    if (Array.isArray(list) && list.length) return list.filter((c) => typeof c === 'string' && c);
  } catch { /* fall back to the standard list */ }
  return CATEGORIES;
}

async function saveCats(env, groupId, list) {
  await env.DB.prepare('UPDATE family_groups SET categories = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(list), now(), groupId).run();
}

export async function postCategory(env, user, me, groupId, form, action) {
  const to = `/family/g/${groupId}/people`;
  if (me.role !== 'admin') return back(to);
  const list = [...catsOf(me)];
  const name = clean(form.get('category'), 30).replace(/\s+/g, ' ');
  if (action === 'add') {
    if (!name) return back(`${to}?done=catempty#fold-cats`);
    if (list.length >= MAX_CATEGORIES) return back(`${to}?done=catfull#fold-cats`);
    if (!list.some((c) => c.toLowerCase() === name.toLowerCase())) list.push(name);
  } else {
    const i = list.indexOf(name);
    if (i < 0) return back(`${to}#fold-cats`);
    if (list.length === 1) return back(`${to}?done=catlast#fold-cats`);
    list.splice(i, 1);
  }
  await saveCats(env, groupId, list);
  return back(`${to}?done=cats#fold-cats`);
}

export function categoriesPanel(base, me) {
  const admin = me.role === 'admin';
  const list = catsOf(me);
  return html`<div>
    <p class="pmeta">Used to sort recipes on the home page. Recipes keep their category if you remove one.</p>
    <ul class="catchips">${list.map((c) => html`<li class="chip">${c}${admin ? html`<form method="post" action="${base}/categories/remove" class="inline">
        <input type="hidden" name="category" value="${c}" />
        <button type="submit" class="x" aria-label="Remove ${c}">✕</button>
      </form>` : ''}</li>`)}</ul>
    ${admin && list.length < MAX_CATEGORIES ? html`<form method="post" action="${base}/categories/add" class="catform" novalidate>
      <label for="newcat" class="sr-only">New category</label>
      <input id="newcat" name="category" maxlength="30" placeholder="New category, like Christmas" autocomplete="off" />
      <button class="btn btn-red" type="submit">Add</button>
    </form>` : ''}
  </div>`;
}
export const categoriesSummary = (me) => ((list) => `${list.length}: ${list.slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''}`)(catsOf(me));

// ---------- personal photos ----------
// Grown-ups set their own; an admin can set anyone's; for a child, the parent or carer who added them (or an admin).
// Children never change photos themselves. Their sign-in picture stays the same either way.
export const memberPhotoUrl = (groupId, m) => (m?.photo_key ? `/family/g/${groupId}/members/${m.user_id}/photo?v=${m.photo_key.slice(-9, -4)}` : '');

export const canChangePhoto = (me, user, target) => me.age_band === 'adult'
  && (me.role === 'admin' || (target.age_band === 'adult' ? target.user_id === user.id : target.parent_id === user.id));

export function photoForm(base, m, user) {
  const self = m.user_id === user.id;
  return html`<details class="pact"><summary class="btn btn-ghost btn-sm"><span aria-hidden="true">📷</span> Change photo<span class="sr-only">${self ? '' : ` for ${m.display_name}`}</span></summary>
    <div class="pactbody">
      <form method="post" action="${base}/members/${m.user_id}/photo" enctype="multipart/form-data" novalidate>
        <label for="mp-${m.user_id}">${self ? 'Your photo' : `${m.display_name}'s photo`}</label>
        <p class="hint">${m.age_band === 'adult' ? 'A face works best.' : 'They still sign in with their picture.'} We shrink it and remove location details. Only your family sees it.</p>
        <input id="mp-${m.user_id}" name="photo" type="file" accept="image/jpeg,image/png,image/webp" data-shrink="600" />
        <button class="btn btn-green btn-sm" type="submit">Save photo</button>
        ${m.photo_key ? html`<button class="btn btn-ghost btn-sm" type="submit" name="remove" value="yes">Remove photo</button>` : ''}
      </form>
    </div>
  </details>`;
}

export async function postMemberPhoto(env, user, me, groupId, targetId, form) {
  const to = `/family/g/${groupId}/people`;
  const t = await env.DB.prepare('SELECT user_id, age_band, parent_id, photo_key FROM family_members WHERE group_id = ? AND user_id = ?').bind(groupId, targetId).first();
  if (!t || !canChangePhoto(me, user, t)) return back(to);
  let key = null;
  if (form.get('remove') !== 'yes') {
    const saved = await storeUpload(env, form.get('photo'), `g/${groupId}/people/${targetId}`);
    if (saved.errors) return back(`${to}?done=photobad#people-h`);
    if (!saved.key) return back(`${to}#people-h`);
    key = `${saved.type}|${saved.key}`;
  }
  await env.DB.prepare('UPDATE family_members SET photo_key = ? WHERE group_id = ? AND user_id = ?').bind(key, groupId, targetId).run();
  if (t.photo_key && env.PHOTOS) await env.PHOTOS.delete(t.photo_key.split('|')[1]);
  await audit(env, user.id, key ? 'family.photo_set' : 'family.photo_removed', groupId, { member: targetId });
  return back(`${to}?done=photo#people-h`);
}

export async function memberPhoto(env, me, groupId, targetId) {
  if (!me) return null;
  const t = await env.DB.prepare('SELECT photo_key FROM family_members WHERE group_id = ? AND user_id = ?').bind(groupId, targetId).first();
  if (!t?.photo_key) return null;
  const [type, key] = t.photo_key.split('|');
  return sendPhoto(env, key, type);
}

// Remove someone's photo from a family when they leave or are removed.
export async function dropMemberPhoto(env, groupId, userId) {
  const t = await env.DB.prepare('SELECT photo_key FROM family_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first();
  if (t?.photo_key && env.PHOTOS) await env.PHOTOS.delete(t.photo_key.split('|')[1]);
}

// ---------- home page photos ----------
export const MAX_HOME_PHOTOS = 60;
const PER_UPLOAD = 6;

export const homePhotos = (env, groupId) => env.DB.prepare('SELECT id, caption, photo_key, created_at FROM family_photos WHERE group_id = ? ORDER BY created_at, id')
  .bind(groupId).all().then((r) => r.results);

export const homePhotoUrl = (groupId, p) => `/family/g/${groupId}/photos/${p.id}`;

const captionFrom = (name) => ((c) => c.charAt(0).toUpperCase() + c.slice(1))(clean(String(name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/^(img|dsc|pxl|photo)\s*\d[\d\s]*$/i, ''), 40));

export async function postHomePhotos(env, user, me, groupId, form) {
  const to = `/family/g/${groupId}/photos`;
  if (me.role !== 'admin') return back(to);
  const have = (await env.DB.prepare('SELECT COUNT(*) AS n FROM family_photos WHERE group_id = ?').bind(groupId).first()).n;
  const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && f.size).slice(0, Math.min(PER_UPLOAD, MAX_HOME_PHOTOS - have));
  if (!files.length) return back(`${to}?done=${have >= MAX_HOME_PHOTOS ? 'photosfull' : 'nophotos'}#add`);
  let bad = 0;
  for (const f of files) {
    const id = randomId(10);
    const saved = await storeUpload(env, f, `g/${groupId}/home/${id}`);
    if (saved.errors || !saved.key) { bad++; continue; }
    await env.DB.prepare('INSERT INTO family_photos (id, group_id, photo_key, photo_type, caption, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, groupId, saved.key, saved.type, captionFrom(f.name), user.id, now()).run();
  }
  await audit(env, user.id, 'family.home_photos', groupId, { added: files.length - bad });
  return back(`${to}?done=${bad ? 'photosome' : 'photos'}#add`);
}

export async function postHomePhotoAction(env, user, me, groupId, photoId, action, form) {
  const to = `/family/g/${groupId}/photos`;
  if (me.role !== 'admin') return back(to);
  const p = await env.DB.prepare('SELECT photo_key FROM family_photos WHERE id = ? AND group_id = ?').bind(photoId, groupId).first();
  if (!p) return back(to);
  if (action === 'remove') {
    await env.DB.prepare('DELETE FROM family_photos WHERE id = ?').bind(photoId).run();
    if (env.PHOTOS) await env.PHOTOS.delete(p.photo_key);
    return back(`${to}?done=photoremoved#grid`);
  }
  await env.DB.prepare('UPDATE family_photos SET caption = ? WHERE id = ?').bind(clean(form.get('caption'), 40), photoId).run();
  return back(`${to}?done=caption#p-${photoId}`);
}

export async function homePhoto(env, me, groupId, photoId) {
  if (!me) return null;
  const p = await env.DB.prepare('SELECT photo_key, photo_type FROM family_photos WHERE id = ? AND group_id = ?').bind(photoId, groupId).first();
  return p ? sendPhoto(env, p.photo_key, p.photo_type) : null;
}

// The "Our family book" panel on the Family page: the name, then a row of home page photos that
// links to the photos page (Jason 3 Dec: the full grid made the page far too long).
export function bookPanel(base, groupId, me, photos, { nameForm }) {
  const admin = me.role === 'admin';
  const newest = [...photos].sort((a, b) => b.created_at - a.created_at);
  const extra = photos.length - 3;
  return html`<section class="panel" aria-labelledby="book-h">
    <h2 id="book-h">Our family book</h2>
    ${nameForm}
    <div class="photosum">
      <div class="photosum-head"><h3 class="label">Home page photos</h3>
        <span class="pmeta">${photos.length ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}${photos.length > 4 ? ' · the top four take turns' : ''}` : 'None yet'}</span></div>
      ${photos.length ? html`<ul class="photorow">${newest.slice(0, extra > 1 ? 3 : 4).map((p) => html`<li><figure class="snap"><img src="${homePhotoUrl(groupId, p)}" alt="${p.caption || 'Family photo'}" loading="lazy" /><figcaption>${p.caption}</figcaption></figure></li>`)}
        ${extra > 1 ? html`<li><a class="photomore" href="${base}/photos">+${extra} more</a></li>` : ''}</ul>`
        : html`<p class="pmeta">${admin ? 'Add a few of your family cooking and eating together: they go on your home page.' : 'An admin can add some.'}</p>`}
      <p class="btnrow">${photos.length ? html`<a class="btn ${admin ? 'btn-red' : 'btn-ghost'}" href="${base}/photos">${admin ? 'Manage photos' : 'See all photos'}</a>` : ''}
        ${admin && photos.length < MAX_HOME_PHOTOS ? html`<a class="btn btn-ghost" href="${base}/photos#add">+ Add photos</a>` : ''}</p>
    </div>
  </section>`;
}

// Colour picker, shown inside the Colour fold on the Family page (admins only).
export function colourForm(base, me) {
  const current = me.colour && COLOURS[me.colour] ? me.colour : 'red';
  return html`<form method="post" action="${base}/colour" class="swatchform">
      <fieldset><legend class="sr-only">Colour of your family book</legend>
        <div class="swatches">${Object.entries(COLOURS).map(([k, label]) => html`<span class="sw">
          <input type="radio" id="col-${k}" name="colour" value="${k}" ${k === current ? raw('checked') : ''} />
          <label for="col-${k}" class="sw-${k}"><span class="sr-only">${label}</span></label>
        </span>`)}</div>
      </fieldset>
      <button class="btn btn-ghost btn-sm" type="submit">Save colour</button>
    </form>`;
}
export const colourName = (me) => COLOURS[me.colour && COLOURS[me.colour] ? me.colour : 'red'];

// The home page photos page (/family/g/:id/photos): upload, captions and removing. Everyone in the family
// can look; only admins change them.
export function photosPageBody(base, groupId, me, photos, done) {
  const admin = me.role === 'admin';
  const flash = {
    photos: 'Photos added to your home page.',
    photosome: "Some photos were added. Others weren't photos we can use, or were over 10 MB.",
    nophotos: 'Choose one or more photos first.',
    photosfull: `You have the most home page photos we keep (${MAX_HOME_PHOTOS}). Remove one to add another.`,
    photoremoved: 'Photo removed.',
    caption: 'Caption saved.',
  }[done];
  const newest = [...photos].sort((a, b) => b.created_at - a.created_at);
  return html`<div class="wrap pagehead">
      <p><a href="${base}/people">← Back to Family</a></p>
      ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <h1>Home page photos</h1>
      <p class="sub">${photos.length ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}. ` : ''}Four show at the top of your home page${photos.length > 4 ? ' and take turns' : ''}; with three or more, they also roll past in "More from our kitchen". Only your family can see them.</p>
    </div>
    <div class="wrap">
      ${admin && photos.length < MAX_HOME_PHOTOS ? html`<form method="post" action="${base}/photos" enctype="multipart/form-data" class="uploadbox wide" id="add" novalidate>
        <label for="homephotos">Add photos <span class="opt">(up to ${PER_UPLOAD} at a time)</span></label>
        <p class="pmeta">They're shrunk and location details are removed.</p>
        <input id="homephotos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple data-shrink="1600" />
        <button class="btn btn-red" type="submit">Upload</button>
      </form>` : ''}
      ${photos.length ? html`<ul class="coverpick big" id="grid">${newest.map((p) => html`<li id="p-${p.id}">
        <figure class="snap"><img src="${homePhotoUrl(groupId, p)}" alt="${p.caption || 'Family photo'}" loading="lazy" /><figcaption>${p.caption}</figcaption></figure>
        ${admin ? html`<details class="pact"><summary class="btn btn-ghost btn-sm">Edit<span class="sr-only"> photo ${p.caption}</span></summary><div class="pactbody">
          <form method="post" action="${base}/photos/${p.id}" novalidate>
            <label for="cap-${p.id}">Caption</label>
            <input id="cap-${p.id}" name="caption" maxlength="40" value="${p.caption}" autocomplete="off" />
            <button class="btn btn-green btn-sm" type="submit">Save caption</button>
          </form>
          <form method="post" action="${base}/photos/${p.id}/remove"><button class="btn btn-ghost btn-sm btn-del" type="submit">Remove photo</button></form>
        </div></details>` : ''}
      </li>`)}</ul>` : html`<p class="pmeta">No photos yet.</p>`}
    </div>`;
}

// Photos (or a child's picture) for drawing people's round avatars on cards, chips and recipe pages.
// Looked up by user id, falling back to the name for people who have since left.
export async function facesFor(env, groupId) {
  const rows = (await env.DB.prepare('SELECT user_id, display_name, picture, photo_key FROM family_members WHERE group_id = ?').bind(groupId).all()).results;
  const byId = new Map(), byName = new Map();
  for (const m of rows) {
    const f = { picture: m.picture || null, photo: memberPhotoUrl(groupId, m) };
    byId.set(m.user_id, f);
    byName.set(m.display_name, f);
  }
  return (userId, name) => byId.get(userId) || byName.get(name) || {};
}
