// Family groups (stage 2, part 1): start a group, invite people by email, accept invites,
// and run the group yourselves (admins, members, leaving, renaming, deleting).
// Switched on by FAMILY_SIGNUP_OPEN = "true" (test only until families open).
import { html, raw, now, randomId, sha256, clean, normEmail, validEmail } from './util.js';
import { page, errorList, field } from './layout.js';
import { sendEmail, rateLimit, audit } from './services.js';
import { COMPANY, HOW_IT_WORKS, esc, brandedEmail } from './emailtext.js';
import { howItWorksFilm } from './howvideo.js';
import { familyDownload } from './account.js';
import { isChild, isUnder13, pictureOf, BANDS, childrenOf, childChangeDetails, childMeta, addChildDetails, kidsLinkBox, kidsKeyFor, postAddChild, postUpdateChild, postRemoveChild, postNewKidsLink, deleteGroupChildren, welcomeBody, postWelcome, tellBox, postTellGrownup } from './children.js';
import { facesFor, colourClass, catsOf, categoriesPanel, categoriesSummary, colourForm, colourName, photosPageBody, bookPanel, homePhotos, homePhotoUrl, memberPhotoUrl, canChangePhoto, photoForm, postMemberPhoto, memberPhoto, dropMemberPhoto, postHomePhotos, postHomePhotoAction, homePhoto, postColour, postCategory } from './familylook.js';
import { homeDeals, postDealStat, goToShop, goToOffer } from './localdeals.js';
import { dealsPage, tillPage, familyArea, areaSettings, saveArea } from './localdeals.js';
import { listPage, postAddItem, postItemAction, postClear, postRecipeToList, listCount } from './list.js';
import { recipesFor, recipeCard, matches, CATEGORIES, getAdd, postAdd, getEdit, postEdit, recipePage, postFav, favouritesPage, postDeleteRecipe, recipePhoto, deleteGroupPhotos } from './recipes.js';

export const familyOpen = (env) => env.FAMILY_SIGNUP_OPEN === 'true';

export const INVITE_DAYS = 14;
export const FAMILY_TERMS_VERSION = '2026-11-v1'; // site/src/pages/family-terms.astro – change both together
export const MAX_GROUPS_PER_PERSON = 5;
export const MAX_PEOPLE_PER_GROUP = 30; // members + invites still waiting
const INVITES_PER_GROUP_PER_DAY = 20;
const NEW_GROUPS_PER_PERSON_PER_DAY = 3;

const DAY = 86400;
const fmtDate = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long' }).format(new Date(t * 1000));
export const bookTitle = (name) => `${name} Family Recipes`;

// "The Hartleys", "hartley family", "Hartley Family Recipes" all become "Hartley".
export function cleanFamilyName(v) {
  let s = clean(v, 60).replace(/\s+/g, ' ');
  s = s.replace(/\s+family(\s+recipes?)?$/i, '').replace(/^the\s+/i, '').trim();
  if (/^[\p{Ll}]/u.test(s)) s = s[0].toUpperCase() + s.slice(1);
  return s;
}
const validFamilyName = (s) => /^\p{L}[\p{L}\p{M}' .-]{0,39}$/u.test(s);
const validPersonName = (s) => s.length >= 1 && s.length <= 30 && /\p{L}/u.test(s);

// ---------- data ----------

export const groupsFor = (env, userId) => env.DB.prepare(
  `SELECT g.id, g.name, g.created_by, m.role, m.display_name,
     (SELECT COUNT(*) FROM family_members x WHERE x.group_id = g.id) AS people
   FROM family_members m JOIN family_groups g ON g.id = m.group_id
   WHERE m.user_id = ? ORDER BY g.name`,
).bind(userId).all().then((r) => r.results);

// One family book each to start (Jason, 3 Dec 2026); people can still be invited into other families.
export const startedOne = (groups, userId) => groups.some((g) => g.created_by === userId);

export const membership = (env, groupId, userId) => env.DB.prepare(
  'SELECT g.id, g.name, g.colour, g.categories, m.user_id, m.role, m.display_name, m.age_band, m.picture, m.parent_id, m.photo_key FROM family_members m JOIN family_groups g ON g.id = m.group_id WHERE m.group_id = ? AND m.user_id = ?',
).bind(groupId, userId).first();

export const membersOf = (env, groupId) => env.DB.prepare(
  "SELECT m.user_id, m.display_name, m.role, m.joined_at, m.age_band, m.picture, m.photo_key FROM family_members m WHERE m.group_id = ? ORDER BY m.age_band != 'adult', m.role, m.display_name COLLATE NOCASE",
).bind(groupId).all().then((r) => r.results);

const pendingInvites = (env, groupId, t = now()) => env.DB.prepare(
  'SELECT id, email, display_name, role, expires_at FROM family_invites WHERE group_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at',
).bind(groupId, t).all().then((r) => r.results);

// Invites for this person's own email that they can accept straight away (their email is already proven by sign-in).
const invitesForEmail = (env, email, t = now()) => env.DB.prepare(
  `SELECT i.id, i.display_name, g.name AS group_name, i.expires_at,
     (SELECT m.display_name FROM family_members m WHERE m.group_id = i.group_id AND m.user_id = i.invited_by) AS inviter
   FROM family_invites i JOIN family_groups g ON g.id = i.group_id
   WHERE i.email = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?
     AND NOT EXISTS (SELECT 1 FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = i.group_id AND u.email = i.email)
   ORDER BY i.created_at DESC`,
).bind(email, t).all().then((r) => r.results);

const countAdmins = (members) => members.filter((m) => m.role === 'admin').length;

// ---------- shared bits ----------

function adultTick(checked, error) {
  return html`<div class="field${error ? ' has-error' : ''}">
    ${error ? html`<p class="error" id="adult-err">${error}</p>` : ''}
    <div class="check"><input type="checkbox" id="adult" name="adult" value="yes" ${checked ? raw('checked') : ''} ${error ? raw('aria-invalid="true" aria-describedby="adult-err"') : ''} />
    <label for="adult">I'm 18 or over. (Children get their own simpler sign-in, added by a parent on the Family page.)</label></div>
  </div>`;
}

function roleChoice(value = 'member') {
  return html`<fieldset class="field">
    <legend>What can they do?</legend>
    <div class="check"><input type="radio" id="role-member" name="role" value="member" ${value !== 'admin' ? raw('checked') : ''} />
      <label for="role-member"><b>Member</b>: add recipes and edit their own</label></div>
    <div class="check"><input type="radio" id="role-admin" name="role" value="admin" ${value === 'admin' ? raw('checked') : ''} />
      <label for="role-admin"><b>Admin</b>: also invite and remove people, and change the family settings</label></div>
  </fieldset>`;
}

const back = (path, done) => new Response(null, { status: 303, headers: { Location: done ? `${path}?done=${done}` : path, 'Cache-Control': 'no-store' } });

function notice(env, user, title, body, status = 400) {
  return page(env, { title, user, status, body: html`<div class="narrow"><h1>${title}</h1>${body}<p><a class="btn btn-ghost" href="/family">Go to my family</a></p></div>` });
}

// ---------- /family ----------

export async function familyHome(request, env, user, url) {
  const [groups, invites] = await Promise.all([groupsFor(env, user.id), invitesForEmail(env, user.email)]);
  if (groups.length === 1 && !invites.length) return back(`/family/g/${groups[0].id}`, url.searchParams.get('done'));
  if (!groups.length && !invites.length) return back('/family/new');
  const flash = { left: "You've left that family group.", deleted: 'The family group has been deleted.' }[url.searchParams.get('done')];
  return page(env, {
    title: 'My family',
    user,
    body: html`<div class="narrow">
      ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <h1>My family</h1>
      ${invites.length ? html`<section class="panel" aria-labelledby="inv-h">
        <h2 id="inv-h">Invitations for you</h2>
        <ul class="rows">${invites.map((i) => html`<li>
          <p class="row-title"><b>${bookTitle(i.group_name)}</b></p>
          <p class="row-meta">${i.inviter ? `From ${i.inviter} · ` : ''}open until ${fmtDate(i.expires_at)}</p>
          <a class="btn btn-green btn-sm" href="/family/invites/${i.id}">Look at this invitation<span class="sr-only"> to ${bookTitle(i.group_name)}</span></a>
        </li>`)}</ul>
      </section>` : ''}
      ${groups.length ? html`<section class="panel" aria-labelledby="grp-h">
        <h2 id="grp-h">Your family groups</h2>
        <ul class="rows">${groups.map((g) => html`<li>
          <p class="row-title"><a href="/family/g/${g.id}"><b>${bookTitle(g.name)}</b></a> ${g.role === 'admin' ? html`<span class="tag">Admin</span>` : ''}</p>
          <p class="row-meta">You're ${g.display_name} · ${g.people} ${g.people === 1 ? 'person' : 'people'}</p>
        </li>`)}</ul>
      </section>` : ''}
      ${groups.length < MAX_GROUPS_PER_PERSON && !startedOne(groups, user.id) ? html`<p><a href="/family/new">Start ${groups.length ? 'your own' : 'a'} family book</a></p>` : ''}
    </div>`,
  });
}

// ---------- start a group ----------

export async function getNewGroup(request, env, user, { values = {}, errors = [] } = {}) {
  if (user.role === 'child') return back('/family');
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const groups = await groupsFor(env, user.id);
  const mine = groups.find((g) => g.created_by === user.id);
  if (mine) {
    return notice(env, user, 'You already have a family book', html`<p>Everyone starts one family book: yours is <a href="/family/g/${mine.id}">${bookTitle(mine.name)}</a>. Invite the rest of the family into it from its Family tab. You can still join other families' books when they invite you.</p>`);
  }
  if (groups.length >= MAX_GROUPS_PER_PERSON) {
    return notice(env, user, "You're in the most family groups we allow", html`<p>You can be in up to ${MAX_GROUPS_PER_PERSON}. Leave one first, or <a href="/contact">contact us</a> if you need more.</p>`);
  }
  return page(env, {
    title: 'Start your family recipe book',
    user,
    status: errors.length ? 400 : 200,
    body: html`<div class="narrow">
      <h1>Start your family recipe book</h1>
      <p class="sub">Free forever. Private to the people you invite. You'll be its first admin.</p>
      ${errorList(errors)}
      <form method="post" action="/family/new" novalidate>
        ${field({ id: 'family_name', label: 'Family name', value: values.family_name, autocomplete: 'family-name', max: 60, hint: "Usually your surname, like Hartley. We'll call it Hartley Family Recipes. You can change it later.", error: err('family_name') })}
        ${field({ id: 'display_name', label: 'Your name', value: values.display_name, autocomplete: 'given-name', max: 30, hint: 'How your family will see you, like Dave or Nana Mags.', error: err('display_name') })}
        ${adultTick(values.adult, err('adult'))}
        <p class="note">By starting a family group you agree to our <a href="${env.SITE_URL}/family-terms/">family terms</a>. Our <a href="${env.SITE_URL}/privacy-and-terms/#families">privacy notice</a> explains how we look after your family's information.</p>
        <button class="btn btn-green" type="submit">Start our recipe book</button>
      </form>
    </div>`,
  });
}

export async function postNewGroup(request, env, user, form) {
  if (user.role === 'child') return back('/family');
  const values = { family_name: cleanFamilyName(form.get('family_name')), display_name: clean(form.get('display_name'), 30), adult: form.get('adult') === 'yes' };
  const errors = [];
  if (!values.family_name) errors.push({ field: 'family_name', msg: 'Enter your family name' });
  else if (!validFamilyName(values.family_name)) errors.push({ field: 'family_name', msg: 'Use letters, spaces, hyphens and apostrophes only, up to 40 characters' });
  if (!validPersonName(values.display_name)) errors.push({ field: 'display_name', msg: 'Enter your name, up to 30 characters' });
  if (!values.adult) errors.push({ field: 'adult', msg: 'Tick to confirm you\'re 18 or over' });
  if (errors.length) return getNewGroup(request, env, user, { values, errors });
  const groups = await groupsFor(env, user.id);
  if (groups.length >= MAX_GROUPS_PER_PERSON || startedOne(groups, user.id)) return getNewGroup(request, env, user);
  if (!(await rateLimit(env, `family:new:${user.id}`, NEW_GROUPS_PER_PERSON_PER_DAY, DAY))) {
    return getNewGroup(request, env, user, { values, errors: [{ field: 'family_name', msg: "You've started a few groups today. Please try again tomorrow." }] });
  }
  const id = randomId();
  const t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO family_groups (id, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(id, values.family_name, user.id, t, t),
    env.DB.prepare("INSERT INTO family_members (group_id, user_id, display_name, role, adult_confirmed_at, joined_at, terms_version) VALUES (?, ?, ?, 'admin', ?, ?, ?)").bind(id, user.id, values.display_name, t, t, FAMILY_TERMS_VERSION),
  ]);
  await audit(env, user.id, 'family.created', id);
  return back(`/family/g/${id}/people`, 'started');
}

// ---------- the group page ----------

export async function peoplePage(request, env, user, groupId, { url = null, errors = [], values = {}, status = 200, areaError = '', kidForm = {}, setup: setupOpt = false } = {}) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const child = isChild(me);
  const [members, invites, area, kids, key, photos] = await Promise.all([membersOf(env, groupId), pendingInvites(env, groupId), familyArea(env, groupId),
    childrenOf(env, groupId), child ? null : kidsKeyFor(env, groupId), child ? [] : homePhotos(env, groupId)]);
  const kidById = Object.fromEntries(kids.map((k) => [k.user_id, k]));
  const admin = me.role === 'admin';
  const admins = countAdmins(members);
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const flash = {
    invited: 'Invitation sent.',
    resent: 'Invitation sent again, with a fresh link.',
    cancelled: 'Invitation cancelled. The link no longer works.',
    joined: "You've joined the family.",
    role: 'Saved.',
    removed: 'They have been removed from the family group.',
    name: 'Your name has been saved.',
    renamed: 'The family name has been saved.',
    area: 'Local deals settings saved.',
    child: 'Child account added. Open the child sign-in link on their device.',
    childsaved: 'Saved.',
    childremoved: 'Child account removed. Recipes they added stay in the book.',
    kidslink: 'New child sign-in link made. The old one no longer works.',
    badpin: 'That PIN was too easy to guess, so it wasn\'t changed. Choose another.',
    photo: 'Photo saved.',
    photobad: "That file isn't a photo we can use, or it's over 10 MB. Try a JPG or PNG.",
    photos: 'Photos added to your home page.',
    photosome: "Some photos were added. Others weren't photos we can use, or were over 10 MB.",
    nophotos: 'Choose one or more photos first.',
    photosfull: 'You have the most home page photos we keep (60). Remove one to add another.',
    photoremoved: 'Photo removed.',
    caption: 'Caption saved.',
    colour: 'Colour saved.',
    cats: 'Categories saved.',
    catempty: 'Type a category name first.',
    catfull: 'You have the most categories we keep (20). Remove one to add another.',
    catlast: "You need at least one category, so that one wasn't removed.",
  }[url?.searchParams.get('done')];
  const tellFlash = child && {
    told: "Your grown-up has been sent a message. If you can, go and find them now too.",
    toldmany: "You've sent a lot of messages today, so this one wasn't sent. Please go and find a grown-up now.",
  }[url?.searchParams.get('done')];
  const full = members.length + invites.length >= MAX_PEOPLE_PER_GROUP;
  const title = bookTitle(me.name);
  const base = `/family/g/${groupId}`;
  // First visit after starting a family (and the forms on it): a short three-step welcome instead of every setting.
  const justDid = url?.searchParams.get('done');
  const setup = !child && me.role === 'admin' && (setupOpt || url?.searchParams.get('done') === 'started' || url?.searchParams.get('setup') === '1');
  const done = html`<a class="btn btn-green" href="${base}">Done: go to our recipe book</a>`;
  const inviteForm = (inSetup = false) => html`<form method="post" action="${base}/invite" novalidate>
            ${inSetup ? raw('<input type="hidden" name="setup" value="1" />') : ''}
            ${field({ id: 'invite_name', label: 'Their name', value: values.invite_name, autocomplete: 'off', max: 30, hint: 'How the family will see them. They can change it.', error: err('invite_name') })}
            ${field({ id: 'invite_email', label: 'Their email address', type: 'email', value: values.invite_email, autocomplete: 'off', max: 254, error: err('invite_email') })}
            ${roleChoice(values.role)}
            <p class="note">For grown-ups (18 or over). ${inSetup ? 'Children don\'t need an email address: add them later on the Family tab.' : html`For children, use “Add a child account”: they don't need an email address.`}</p>
            <button class="btn btn-red" type="submit">Send invitation</button>
          </form>`;
  const ageTag = (m) => (m.age_band === 'adult' ? html`<span class="role">Adult</span>` : html`<span class="role ${m.age_band === 'under13' ? 'child' : 'teen'}">${BANDS[m.age_band]}</span>`);

  const person = (m) => {
    const self = m.user_id === user.id;
    const kid = kidById[m.user_id];
    const canKid = kid && !child && (admin || kid.parent_id === user.id);
    const actions = child ? '' : html`
      ${canChangePhoto(me, user, { ...m, parent_id: kid?.parent_id }) ? photoForm(base, m, user) : ''}
      ${self && !kid ? html`<details class="pact"><summary class="btn btn-ghost btn-sm">Change your name</summary><div class="pactbody">
        <form method="post" action="${base}/me" class="nameform" novalidate>
          <label for="my-name">Your name in this family</label>
          <input id="my-name" name="display_name" type="text" maxlength="30" value="${me.display_name}" autocomplete="given-name" />
          <button class="btn btn-green btn-sm" type="submit">Save name</button>
        </form></div></details>` : ''}
      ${canKid ? childChangeDetails(base, kid) : ''}
      ${admin && !self && !kid ? html`<form method="post" action="${base}/members/${m.user_id}/role">
          <input type="hidden" name="role" value="${m.role === 'admin' ? 'member' : 'admin'}" />
          <button class="btn btn-ghost btn-sm" type="submit">${m.role === 'admin' ? 'Remove admin' : 'Make admin'}<span class="sr-only">: ${m.display_name}</span></button>
        </form>
        <details class="pact"><summary class="btn btn-ghost btn-sm">Remove<span class="sr-only"> ${m.display_name}</span></summary><div class="pactbody">
          <p>${m.display_name} will stop seeing ${title}. Recipes they added stay.</p>
          <form method="post" action="${base}/members/${m.user_id}/remove"><button class="btn btn-red btn-sm" type="submit">Remove ${m.display_name} from the family</button></form>
        </div></details>` : ''}`;
    return html`<li class="person">
      <span class="pav">${avatar(m.display_name, m.picture, memberPhotoUrl(groupId, m))}</span>
      <div class="nm"><b>${m.display_name}</b>${self ? ' (you)' : ''}<br />
        ${m.role === 'admin' ? html`<span class="role admin">Admin</span>` : html`<span class="role">Member</span>`}${ageTag(m)}
        ${kid ? childMeta(kid) : html`<p class="pmeta">Joined ${fmtDate(m.joined_at)}</p>`}
      </div>
      <div class="pbtns">${actions}</div>
    </li>`;
  };

  const peoplePanel = html`<section class="panel" aria-labelledby="people-h">
    <h2 id="people-h">Our people</h2>
    <ul class="plist">${members.map(person)}
      ${invites.map((i) => html`<li class="person">
        <span class="pav">${avatar(i.display_name)}</span>
        <div class="nm"><b>${i.display_name}</b><br /><span class="role sent">Invite sent</span>${i.role === 'admin' ? html`<span class="role admin">Admin</span>` : ''}
          <p class="pmeta">${admin ? `${i.email} · ` : ''}link works until ${fmtDate(i.expires_at)}</p></div>
        ${admin ? html`<div class="pbtns">
          <form method="post" action="${base}/invites/${i.id}/resend"><button class="btn btn-ghost btn-sm" type="submit">Send again<span class="sr-only"> to ${i.display_name}</span></button></form>
          <form method="post" action="${base}/invites/${i.id}/cancel"><button class="btn btn-ghost btn-sm" type="submit">Cancel<span class="sr-only"> invitation for ${i.display_name}</span></button></form>
        </div>` : ''}
      </li>`)}
    </ul>
    ${child ? '' : html`<div class="paddrow">
      ${admin ? (full ? html`<p class="note">Your group has ${MAX_PEOPLE_PER_GROUP} people (including invitations). <a href="/contact">Contact us</a> if you need more.</p>` : html`<details class="pbig" id="invite" ${errors.some((e) => e.field.startsWith('invite')) ? raw('open') : ''}>
        <summary class="btn btn-red"><span aria-hidden="true">✉️</span> Invite someone</summary>
        <div class="pactbody">
          <h3>Invite someone</h3>
          <p>They'll get an email with a link. It works for ${INVITE_DAYS} days. They sign in with that email address, so check it's the one they use.</p>
          ${inviteForm()}
        </div>
      </details>`) : ''}
      ${addChildDetails(env, base, kids.length, kidForm)}
    </div>
    <div class="note-child"><span aria-hidden="true">🧒</span> Child accounts are set up by a parent or carer and need no email. Children can add recipes and edit their own, but can't delete anything or invite people. Under 13s never see deals, and nobody under 18 sees alcohol deals.</div>
    ${kids.length ? kidsLinkBox(request, base, key, admin) : ''}
    <p class="pmeta">One person can belong to several family books (like a grandparent in each of their children's books) and switch between them from their menu.</p>`}
  </section>`;

  const bookPanelHtml = bookPanel(base, groupId, me, photos, {
    nameForm: admin ? html`<form method="post" action="${base}/rename" novalidate>
      ${field({ id: 'family_name', label: 'Family name', value: values.family_name ?? me.name, autocomplete: 'off', max: 60, hint: `Shown as "${title}".`, error: err('family_name') })}
      <button class="btn btn-red btn-sm" type="submit">Save name</button>
    </form>` : html`<p><b>${title}</b></p><p class="note">Only admins can change the family settings.</p>`,
  });

  const leavePanel = html`<section class="panel quiet" aria-labelledby="dlbook-h">
    <h2 id="dlbook-h">Download our recipes</h2>
    <p>Keep a copy of every recipe in ${title}: a <a href="${base}/download.html" download>readable copy</a> you can open or print, or a <a href="${base}/download.json" download>data file</a>. Photos aren't included.</p>
  </section>
  ${fold('leave', admin ? 'Leave or delete' : 'Leave this family', admin ? 'Leave the family, or delete the whole book' : 'Stop seeing this recipe book', html`    ${admin && admins === 1 && members.length > 1
      ? html`<p>You're the only admin. Make someone else an admin first, then you can leave.</p>`
      : html`<p>${members.length === 1 ? "You're the only person here, so leaving deletes the group." : "You'll stop seeing this family's recipe book. An admin can invite you back."}</p>
        <form method="post" action="${base}/leave"><button class="btn btn-ghost" type="submit">${members.length === 1 ? 'Leave and delete the group' : 'Leave this family'}</button></form>`}
    ${admin ? html`<details class="danger-zone" ${err('confirm') ? raw('open') : ''}>
      <summary>Delete this family group</summary>
      <p>This removes the group for everyone, straight away. It can't be undone. <a href="${base}/download.html" download>Download the recipes</a> first if you want to keep them.</p>
      <form method="post" action="${base}/delete" novalidate>
        ${err('confirm') ? html`<p class="error" id="confirm-err">${err('confirm')}</p>` : ''}
        <div class="check"><input type="checkbox" id="confirm" name="confirm" value="yes" ${err('confirm') ? raw('aria-invalid="true" aria-describedby="confirm-err"') : ''} />
          <label for="confirm">I understand that ${title} will be deleted${members.length > 1 ? ` for all ${members.length} people in it` : ''}</label></div>
        <button class="btn btn-red" type="submit">Delete family group</button>
      </form>
    </details>` : ''}
`, !!err('confirm'), 'Show')}`;

  if (setup) {
    const others = [...members.filter((m) => m.user_id !== user.id), ...invites];
    const tick = (on) => (on ? html`<span class="stepdone">Done ✓</span>` : '');
    return famPage(env, user, me, {
      title: 'Welcome',
      active: 'family',
      status: errors.length ? 400 : status,
      body: html`<div class="wrap pagehead">
        ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
        <h1>${title} is ready</h1>
        <p class="sub">Three quick things to get going. Skip any of them: you can do them later from the Family tab.</p>
        ${errorList(errors)}
      </div>
      <div class="wrap setupsteps">
        <section class="panel" id="step-invite" aria-labelledby="s1-h">
          <h2 id="s1-h"><span class="stepno" aria-hidden="true">1</span> Invite your family ${tick(others.length)}</h2>
          ${others.length ? html`<p>Invited so far: ${others.map((o) => o.display_name).join(', ')}.</p>` : html`<p>They'll get an email with a link. It works for ${INVITE_DAYS} days.</p>`}
          ${full ? html`<p class="note">Your group is full.</p>` : inviteForm(true)}
        </section>
        <div id="step-area">${areaSettings(base, area || {}, values, areaError, { setup: true, done: !!area?.area_district })}</div>
        <section class="panel" id="step-recipe" aria-labelledby="s3-h">
          <h2 id="s3-h"><span class="stepno" aria-hidden="true">3</span> Add your first recipe</h2>
          <p>Paste a link from a recipe website, or type in a family favourite.</p>
          <p><a class="btn btn-red" href="${base}/add">+ Add a recipe</a></p>
        </section>
        <p class="done-row">${done}</p>
        <p class="note">Photos, colour, categories and child accounts are on the <a href="${base}/people">Family tab</a> whenever you want them.</p>
      </div>`,
    });
  }

  return famPage(env, user, me, {
    title: 'Family',
    active: 'family',
    head: child ? '' : raw('<script src="/family-add.js" defer></script>'),
    status: errors.length || kidForm.errors?.length ? 400 : status,
    body: html`<div class="wrap pagehead">
      ${flash ? html`<div class="flash" role="status">${flash}</div>` : ''}
      <h1>${setup ? 'Now invite your family' : child ? 'Our family' : 'Make it yours'}</h1>
      <p class="sub">${setup
        ? html`${title} is ready. Invite as many people as you like now, or later from here. When you're finished, press Done.`
        : child ? html`Who's in ${title}.` : html`Name your family book and set up your people.${admin ? '' : ' Only admins can change the family settings.'}`}</p>
      ${setup ? html`<p>${done}</p>` : ''}
      ${errorList(errors)}
    </div>
    ${child ? html`<div class="wrap famone">${tellBox(base, tellFlash)}${peoplePanel}</div>` : html`<div class="wrap famgrid">
      <div class="famcol">
        ${bookPanelHtml}
        ${admin ? fold('colour', 'Colour', html`<span class="swdot sw-${me.colour && me.colour !== 'red' ? me.colour : 'red'}" aria-hidden="true"></span>${colourName(me)}`, colourForm(base, me), justDid === 'colour') : ''}
        ${fold('cats', 'Categories', categoriesSummary(me), categoriesPanel(base, me), /^cat/.test(justDid || ''), admin ? 'Change' : 'Show')}
        ${admin ? fold('area', 'Local deals', areaSummary(area), areaSettings(base, area || {}, values, areaError, { bare: true }), !!areaError || justDid === 'area') : ''}
        ${leavePanel}
        <p class="done-row">${done}</p>
      </div>
      <div class="famcol">
        ${peoplePanel}
      </div>
    </div>`}`,
  });
}


// The home page photos page, linked from the Family page.
async function photosPage(env, user, groupId, url) {
  const me = await membership(env, groupId, user.id);
  if (!me || isChild(me)) return null;
  const photos = await homePhotos(env, groupId);
  return famPage(env, user, me, {
    title: 'Home page photos',
    active: 'family',
    head: raw('<script src="/family-add.js" defer></script>'),
    body: photosPageBody(`/family/g/${groupId}`, groupId, me, photos, url.searchParams.get('done')),
  });
}

// A folding settings bar on the Family page: closed, it shows the current choice (Jason 3 Dec: the page was too long).
function fold(id, title, summary, body, open = false, verb = 'Change') {
  return html`<details class="fold" id="fold-${id}" ${open ? raw('open') : ''}>
    <summary><span class="ft">${title}</span><span class="fs">${summary}</span><span class="fc">${verb}<span class="sr-only"> ${title.toLowerCase()}</span></span></summary>
    <div class="foldbody">${body}</div>
  </details>`;
}
const areaSummary = (a) => (a?.area_district ? `${a.area_district} · within ${a.area_miles || 15} miles${a.no_alcohol ? ' · no alcohol' : ''}` : 'Not set yet');

// ---------- family look (same as the demo and the Lewis family site) ----------

const COLOURS = ['#E0301E', '#1F7A4D', '#2F6FDB', '#8A4FBF', '#B4580F', '#1E2A4A'];
export function avatar(name, picture = null, photo = '') {
  if (photo) return html`<img class="av av-img" src="${photo}" alt="" />`;
  if (picture) return html`<span class="av av-pic" aria-hidden="true">${pictureOf(picture)}</span>`;
  const words = String(name).trim().split(/\s+/);
  const initials = (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0][0]).toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return html`<span class="av av-${h % COLOURS.length}" aria-hidden="true">${initials}</span>`;
}

const NAV = [
  ['', 'All recipes', 'home', '🏠', 'Home'],
  ['/favourites', 'Favourites', 'favs', '❤️', 'Favourites'],
  ['/list', 'Shopping list', 'list', '🛒', 'List'],
  ['/deals', 'Local deals', 'deals', '🏷️', 'Deals'],
  ['/people', 'Family', 'family', '👪', 'Family'],
];

// Page shell for everything inside a family: the family's own header, tabs, person menu and footer.
export async function famPage(env, user, me, { title, active = '', body, status = 200, head = '' }) {
  const base = `/family/g/${me.id}`;
  const [groups, toBuy] = await Promise.all([groupsFor(env, user.id), listCount(env, me.id)]);
  const nav = isUnder13(me) ? NAV.filter(([, , key]) => key !== 'deals') : NAV;
  const child = isChild(me);
  const current = (key) => (active === key ? raw('aria-current="page" class="on"') : '');
  const header = html`<header class="site fam">
    <div class="wrap">
      <a href="${base}" class="famlogo"><b>${me.name} Family</b><span>Recipes</span></a>
      <nav class="main" aria-label="${me.name} Family Recipes">
        ${nav.map(([href, label, key]) => html`<a href="${base}${href}" ${current(key)}>${label}${key === 'list' && toBuy ? html`<span class="count" aria-hidden="true">${toBuy}</span><span class="sr-only"> (${toBuy} to get)</span>` : ''}</a>`)}
      </nav>
      <div class="spacer"></div>
      <details class="who">
        <summary>${avatar(me.display_name, me.picture, memberPhotoUrl(me.id, me))}<span class="nm">${me.display_name}</span><span class="sr-only"> – your menu</span></summary>
        <div class="whomenu">
          <p class="whoami">${child ? `Signed in as ${me.display_name}` : `Signed in as ${user.email}`}</p>
          ${groups.length > 1 ? html`<p class="whohead">Switch family</p><ul>${groups.map((g) => html`<li><a href="/family/g/${g.id}" ${g.id === me.id ? raw('aria-current="page"') : ''}>${bookTitle(g.name)}</a></li>`)}</ul>` : ''}
          <ul>
            <li><a href="${base}/people">${child ? 'Our family' : 'People and settings'}</a></li>
            ${child ? '' : html`<li><a href="${base}/phone" ${active === 'phone' ? raw('aria-current="page"') : ''}>Add recipes from your phone</a></li>`}
            ${groups.length < MAX_GROUPS_PER_PERSON && !child && !startedOne(groups, user.id) ? html`<li><a href="/family/new">Start your own family book</a></li>` : ''}
            ${child ? '' : html`<li><a href="/account">Your account</a></li>`}
            ${user.is_producer ? html`<li><a href="/producer">My producer listing</a></li>` : ''}
            ${user.role === 'owner' || user.role === 'moderator' ? html`<li><a href="/admin">Admin</a></li>` : ''}
          </ul>
          <form method="post" action="/signout"><button class="btn btn-ghost btn-sm" type="submit">Sign out</button></form>
        </div>
      </details>
      <a href="${base}/add" class="btn btn-red addbtn" ${current('add')}>+<span class="long"> Add a recipe</span></a>
    </div>
  </header>`;
  const footer = html`<footer class="site fam">
    <div class="wrap">
      <span>${bookTitle(me.name)}. Just for us. · Powered by <b>Roots &amp; Pantry</b></span>
      <span><a href="/producers">Local producers</a> · <a href="${env.SITE_URL}/privacy-and-terms/">Privacy &amp; terms</a> · <a href="${env.SITE_URL}/accessibility/">Accessibility</a> · <a href="/contact">Contact</a></span>
    </div>
  </footer>`;
  const tabbar = html`<nav class="tabbar" aria-label="${me.name} Family Recipes (bottom)">
    ${nav.map(([href, , key, icon, short]) => html`<a href="${base}${href}" ${current(key)}><span class="i" aria-hidden="true">${icon}</span>${short}${key === 'list' && toBuy ? html`<span class="count" aria-hidden="true">${toBuy}</span><span class="sr-only"> (${toBuy} to get)</span>` : ''}</a>`)}
  </nav>`;
  return page(env, { title: title ? `${title} | ${bookTitle(me.name)}` : bookTitle(me.name), user, status, body, bodyClass: `fam ${colourClass(me)}`.trim(), head: html`${raw('<link rel="stylesheet" href="/family.css" /><script src="/family-fav.js" defer></script><script src="/family-lightbox.js" defer></script>')}${child ? '' : raw('<link rel="manifest" href="/manifest.webmanifest" /><meta name="theme-color" content="#1F7A4D" /><script src="/family-app.js" defer></script>')}${head}`, header, footer, after: tabbar });
}

const PLACEHOLDER_SNAPS = [
  ['🍕', 'Pizza night', 'c1 t1'],
  ['🍲', 'Soup after a wet walk', 'c2 t2'],
  ['🍰', "Nana's sponge", 'c3 t3'],
  ['🥩', "Sunday's roast", 'c4 t4'],
];
const blankSnap = ([icon, caption, cls]) => html`<figure class="snap ${cls}"><div class="blank"><span aria-hidden="true">${icon}</span></div><figcaption>${caption}</figcaption></figure>`;

// The family's home: the recipe book, in the demo's layout. Filters are plain links (no JavaScript needed).
export async function familyHomePage(request, env, user, groupId, url) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const [members, all, photos] = await Promise.all([membersOf(env, groupId), recipesFor(env, groupId, user.id), homePhotos(env, groupId)]);
  const dealsStrip = await homeDeals(env, groupId, me, all);
  const face = await facesFor(env, groupId);
  const base = `/family/g/${groupId}`;
  // Up to 4 of the family's own photos, in a different order each visit; placeholders until they add some.
  const shown = photos.map((p) => [Math.random(), p]).sort((a, b) => a[0] - b[0]).slice(0, 4).map(([, p]) => p);
  const photoSnap = (p, cls) => html`<figure class="snap ${cls}"><img src="${homePhotoUrl(groupId, p)}" alt="" /><figcaption>${p.caption}</figcaption></figure>`;
  const q = (url?.searchParams.get('q') || '').trim().slice(0, 80);
  const cat = url?.searchParams.get('c') || '';
  const by = url?.searchParams.get('by') || '';
  const flash = { joined: `Welcome to ${bookTitle(me.name)}, ${me.display_name}.`, deleted: 'Recipe deleted.' }[url?.searchParams.get('done')];
  const alone = members.length === 1;
  const filtered = all.filter((r) => (!q || matches(r, q)) && (!cat || r.category === cat) && (!by || r.added_by_name === by));
  const filtering = Boolean(q || cat || by);
  const count = all.length;
  const lead = count === 0
    ? 'Our shared recipe book. Spot a recipe online, share it here, and the whole family can find it.'
    : `${count} ${count === 1 ? 'recipe' : 'recipes'} saved by the family. Find one, share one, and grab a deal from producers down the road.`;
  const own = catsOf(me);
  const cats = [...own, ...new Set(all.map((r) => r.category).filter((c) => c && !own.includes(c)))].filter((c) => all.some((r) => r.category === c));
  const people = [...new Set(all.map((r) => r.added_by_name))];
  const link = (params) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, c: cat, by, ...params })) if (v) p.set(k, v);
    const s = p.toString();
    return `${base}${s ? `?${s}` : ''}#all`;
  };
  const chip = (label, href, on) => html`<a class="chip" href="${href}" ${on ? raw('aria-current="true"') : ''}>${label}</a>`;
  return famPage(env, user, me, {
    active: 'home',
    body: html`
      ${flash ? html`<div class="wrap"><div class="flash" role="status">${flash}</div></div>` : ''}
      <section class="hero herbs-hero">
        <div class="wrap">
          <div>
            <h1>Everything we love to cook, <span class="l2">all in one place.</span></h1>
            <p class="lead">${lead}</p>
            <form class="search" role="search" method="get" action="${base}#all">
              <label class="sr-only" for="q">Search recipes or ingredients</label>
              <input type="search" name="q" id="q" placeholder="Search recipes or ingredients" autocomplete="off" maxlength="80" value="${q}" />
              <button class="btn btn-red" type="submit">Search</button>
            </form>
          </div>
          <div class="collagewrap">
            <div class="collage" aria-hidden="true" ${photos.length > shown.length ? raw(`data-pool="${esc(JSON.stringify(photos.map((p) => ({ src: homePhotoUrl(groupId, p), caption: p.caption }))))}"`) : ''}>${shown.length ? shown.map((p, i) => photoSnap(p, `c${i + 1}`)) : PLACEHOLDER_SNAPS.map(blankSnap)}</div>
          </div>
        </div>
      </section>
      ${count === 0 ? html`<section class="block herbs-1">
        <div class="wrap empty">
          ${shown.length ? photoSnap(shown[0], 'tilt-l') : blankSnap(['🍳', 'Your first recipe', 'tilt-l'])}
          <p>No recipes yet. Share the first one and it'll appear here.</p>
          <a class="btn btn-red" href="${base}/add">+ Add the first recipe</a>
          ${alone && me.role === 'admin' ? html`<p class="nudge">Cooking's better together. <a href="${base}/people">Invite your family</a> so they can add theirs too.</p>` : ''}
        </div>
      </section>` : html`
      <nav class="filters" aria-label="Filter recipes">
        <div class="wrap">
          <div class="fgroup"><b>Show me</b>${chip('Everything', link({ c: '' }), !cat)}${cats.map((c) => chip(c, link({ c }), c === cat))}</div>
          ${people.length > 1 ? html`<div class="fgroup people"><b>Added by</b>${people.map((n) => html`<a class="chip" href="${link({ by: by === n ? '' : n })}" ${n === by ? raw('aria-current="true"') : ''}>${((f) => avatar(n, f.picture, f.photo))(face(null, n))}${n}</a>`)}</div>` : ''}
        </div>
      </nav>
      ${filtering ? '' : html`<section class="block herbs-1">
        <div class="wrap">
          <h2>Just added</h2>
          <p class="sub">The latest finds from the family, newest first.</p>
          <div class="grid featured">${all.slice(0, 5).map((r) => recipeCard(groupId, r, base, face))}</div>
        </div>
      </section>`}
      <section class="block herbs-2" id="all">
        <div class="wrap">
          <h2>${filtering ? (cat || (by ? `Added by ${by}` : 'Search results')) : 'All recipes'}</h2>
          <p class="sub">${filtering
            ? html`${filtered.length} ${filtered.length === 1 ? 'recipe' : 'recipes'}${q ? html` matching “${q}”` : ''}. <a href="${base}#all">Show everything</a>`
            : 'Everything the family has saved, newest first.'}</p>
          ${filtered.length ? html`<div class="grid">${filtered.map((r) => recipeCard(groupId, r, link({}).replace('#all', ''), face))}</div>` : html`<p class="noresults">Nothing matches that yet. Try another word, or <a href="${base}/add">add a recipe</a>.</p>`}
        </div>
      </section>`}
      ${dealsStrip}
      ${!filtering && photos.length >= 3 ? html`<section class="strip-wrap" aria-labelledby="kitchen-h">
        <div class="wrap">
          <h2 id="kitchen-h">More from our kitchen</h2>
          <p class="sub">Cooked, eaten, photographed.</p>
          <div class="strip" data-roll>${[...photos].sort((x, y) => y.created_at - x.created_at).map((p) => html`<figure class="snap" ${p.created_at > now() - 7 * 86400 ? raw('data-new') : ''}><img src="${homePhotoUrl(groupId, p)}" alt="${p.caption || 'Family photo'}" loading="lazy" decoding="async" /><figcaption>${p.caption}</figcaption></figure>`)}</div>
        </div>
      </section>` : ''}`,
    head: photos.length ? raw(`<script src="/family-strip.js" defer></script>${photos.length > shown.length ? '<script src="/family-collage.js" defer></script>' : ''}`) : '',
  });
}

const COMING = {
  deals: ['Local deals', 'Offers from independent producers near you, matched to what your family cooks.'],
};

export async function comingSoonPage(request, env, user, groupId, key) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  const [title, text] = COMING[key];
  return famPage(env, user, me, {
    title,
    active: key,
    body: html`<div class="wrap pagehead">
      <h1>${title}</h1>
      <p class="sub">${text}</p>
      <div class="callout"><p><b>Coming soon.</b> We're building this next. ${key === 'deals' ? html`In the meantime, <a href="/producers">see producers near you</a>.` : ''}</p></div>
      <p><a class="btn btn-ghost" href="/family/g/${groupId}">Back to our recipes</a></p>
    </div>`,
  });
}

// ---------- invitations ----------

export function inviteEmail(origin, { toName, inviter, groupName, email, token }) {
  const book = bookTitle(groupName);
  const link = `${origin}/family/join/${token}`;
  const small = 'font-size:13px;color:#4A5268';
  return {
    subject: `${inviter} invited you to ${book}`,
    text: `Hi ${toName},\n\n${inviter} has invited you to join ${book} on Roots & Pantry, a free, private recipe book for your family.\n\nTo join, open this link within ${INVITE_DAYS} days:\n${link}\n\nYou'll sign in with this email address (${email}) using a code we email you. No password needed.\n\nNew to Roots & Pantry? Save family recipes in one place, share a shopping list, and get exclusive deals from independent food producers near you. See how it works:\n${HOW_IT_WORKS}\n\nNot expecting this? You can ignore it. Nothing happens unless you open the link and sign in.\n\nRoots & Pantry\nhello@rootsandpantry.co.uk\n\n${COMPANY}`,
    html: brandedEmail(origin, `<p style="margin:0 0 14px">Hi ${esc(toName)},</p>
<p style="margin:0 0 18px">${esc(inviter)} has invited you to join <b>${esc(book)}</b> on Roots &amp; Pantry, a free, private recipe book for your family.</p>
<p style="margin:0 0 18px"><a href="${link}" style="display:inline-block;background:#D42A17;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">Join ${esc(book)}</a></p>
<p style="margin:0 0 18px;${small}">The link works for ${INVITE_DAYS} days. You'll sign in with this email address (${esc(email)}) using a code we email you. No password needed. If the button doesn't work, copy this link: <a href="${link}" style="color:#1E2A4A;word-break:break-all">${link}</a></p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="background:#FDF3D0;border-radius:10px;padding:12px 16px;font-size:14px;line-height:1.6">New to Roots &amp; Pantry? Save family recipes in one place, share a shopping list, and get exclusive deals from independent food producers near you.<br><a href="${HOW_IT_WORKS}" style="color:#1E2A4A;font-weight:bold">See how it works</a></td></tr></table>
<p style="margin:0 0 14px;${small}">Not expecting this? You can ignore it. Nothing happens unless you open the link and sign in.</p>
<p style="margin:0 0 6px">Roots &amp; Pantry<br><a href="mailto:hello@rootsandpantry.co.uk" style="color:#1E2A4A">hello@rootsandpantry.co.uk</a></p>`),
  };
}

async function sendInvite(request, env, { inviteId, toName, email, groupName, inviter }) {
  const token = randomId(24);
  const t = now();
  await env.DB.prepare('UPDATE family_invites SET token_hash = ?, expires_at = ?, created_at = ? WHERE id = ?')
    .bind(await sha256(token), t + INVITE_DAYS * DAY, t, inviteId).run();
  const mail = inviteEmail(new URL(request.url).origin, { toName, inviter, groupName, email, token });
  await sendEmail(env, { to: email, replyTo: env.NOTIFY_EMAIL, subject: mail.subject, text: mail.text, html: mail.html });
}

export async function postInvite(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  const values = { invite_name: clean(form.get('invite_name'), 30), invite_email: normEmail(form.get('invite_email')), role: form.get('role') === 'admin' ? 'admin' : 'member' };
  const errors = [];
  if (!validPersonName(values.invite_name)) errors.push({ field: 'invite_name', msg: 'Enter their name, up to 30 characters' });
  if (!validEmail(values.invite_email)) errors.push({ field: 'invite_email', msg: 'Enter a valid email address, like name@example.co.uk' });
  const t = now();
  if (!errors.length) {
    const [already, waiting, members, invites] = await Promise.all([
      env.DB.prepare('SELECT 1 FROM family_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND u.email = ?').bind(groupId, values.invite_email).first(),
      env.DB.prepare('SELECT 1 FROM family_invites WHERE group_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?').bind(groupId, values.invite_email, t).first(),
      membersOf(env, groupId),
      pendingInvites(env, groupId, t),
    ]);
    if (already) errors.push({ field: 'invite_email', msg: "They're already in this family" });
    else if (waiting) errors.push({ field: 'invite_email', msg: "They've already been invited. Use Send again in the list above." });
    else if (members.length + invites.length >= MAX_PEOPLE_PER_GROUP) errors.push({ field: 'invite_email', msg: `A family group can have up to ${MAX_PEOPLE_PER_GROUP} people` });
  }
  if (!errors.length && !(await rateLimit(env, `family:invite:${groupId}`, INVITES_PER_GROUP_PER_DAY, DAY))) {
    errors.push({ field: 'invite_email', msg: "You've sent a lot of invitations today. Please try again tomorrow." });
  }
  const setup = form.get('setup') === '1';
  if (errors.length) return peoplePage(request, env, user, groupId, { errors, values, setup });
  const id = randomId();
  await env.DB.prepare('INSERT INTO family_invites (id, group_id, email, display_name, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, groupId, values.invite_email, values.invite_name, values.role, `pending:${id}`, user.id, t, t).run();
  await sendInvite(request, env, { inviteId: id, toName: values.invite_name, email: values.invite_email, groupName: me.name, inviter: me.display_name });
  await audit(env, user.id, 'family.invited', groupId, { invite: id, role: values.role });
  if (setup) return back(`/family/g/${groupId}/people?setup=1&done=invited#step-invite`);
  return back(`/family/g/${groupId}/people`, 'invited');
}

export async function postInviteAction(request, env, user, groupId, inviteId, action) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  const inv = await env.DB.prepare('SELECT * FROM family_invites WHERE id = ? AND group_id = ? AND accepted_at IS NULL AND revoked_at IS NULL').bind(inviteId, groupId).first();
  if (!inv) return back(`/family/g/${groupId}/people`);
  if (action === 'cancel') {
    await env.DB.prepare('UPDATE family_invites SET revoked_at = ? WHERE id = ?').bind(now(), inviteId).run();
    await audit(env, user.id, 'family.invite_cancelled', groupId, { invite: inviteId });
    return back(`/family/g/${groupId}/people`, 'cancelled');
  }
  if (!(await rateLimit(env, `family:invite:${groupId}`, INVITES_PER_GROUP_PER_DAY, DAY))) {
    return peoplePage(request, env, user, groupId, { errors: [{ field: 'invite_email', msg: "You've sent a lot of invitations today. Please try again tomorrow." }] });
  }
  await sendInvite(request, env, { inviteId, toName: inv.display_name, email: inv.email, groupName: me.name, inviter: me.display_name });
  await audit(env, user.id, 'family.invite_resent', groupId, { invite: inviteId });
  return back(`/family/g/${groupId}/people`, 'resent');
}

const maskEmail = (e) => {
  const [local, domain] = e.split('@');
  return `${local.slice(0, Math.min(2, local.length))}${'•'.repeat(Math.max(1, Math.min(6, local.length - 2)))}@${domain}`;
};

// The link in the email. Anyone can open it; only the invited email address can accept.
export async function joinLink(request, env, user, token) {
  const inv = await env.DB.prepare(
    `SELECT i.*, g.name AS group_name FROM family_invites i JOIN family_groups g ON g.id = i.group_id WHERE i.token_hash = ?`,
  ).bind(await sha256(token)).first();
  const t = now();
  if (!inv || inv.revoked_at || (!inv.accepted_at && inv.expires_at <= t)) {
    return page(env, { title: "This invitation link doesn't work", user, status: 404, body: html`<div class="narrow"><h1>This invitation link doesn't work</h1><p>It may have expired (links work for ${INVITE_DAYS} days), been cancelled, or been replaced by a newer email. Ask whoever invited you to send it again.</p></div>` });
  }
  if (inv.accepted_at) return user ? back(`/family/g/${inv.group_id}`) : back(`/signin?next=/family`);
  if (!user) {
    return page(env, {
      title: `Join ${bookTitle(inv.group_name)}`,
      body: html`<div class="narrow">
        <h1>You're invited to ${bookTitle(inv.group_name)}</h1>
        <p class="sub">A free, private recipe book for your family on Roots &amp; Pantry.</p>
        <p>To join, sign in with the email address this invitation was sent to (${maskEmail(inv.email)}). We'll email you a 6-digit code. No password needed.</p>
        <p><a class="btn btn-green" href="/signin?next=/family/join/${token}">Sign in to join</a></p>
        ${howItWorksFilm()}
      </div>`,
    });
  }
  if (normEmail(user.email) !== inv.email) {
    return page(env, {
      title: 'This invitation is for someone else',
      user,
      status: 403,
      body: html`<div class="narrow">
        <h1>This invitation is for a different email address</h1>
        <p>You're signed in as ${user.email}, but this invitation was sent to ${maskEmail(inv.email)}.</p>
        <p>Sign out, then open the link again and sign in with that address. Or ask whoever invited you to send it to ${user.email} instead.</p>
        <form method="post" action="/signout"><button class="btn btn-ghost" type="submit">Sign out</button></form>
      </div>`,
    });
  }
  return back(`/family/invites/${inv.id}`);
}

async function openInviteFor(env, user, inviteId) {
  return env.DB.prepare(
    `SELECT i.*, g.name AS group_name,
       (SELECT m.display_name FROM family_members m WHERE m.group_id = i.group_id AND m.user_id = i.invited_by) AS inviter
     FROM family_invites i JOIN family_groups g ON g.id = i.group_id
     WHERE i.id = ? AND i.email = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`,
  ).bind(inviteId, normEmail(user.email), now()).first();
}

export async function getAccept(request, env, user, inviteId, { values = null, errors = [] } = {}) {
  const inv = await openInviteFor(env, user, inviteId);
  if (!inv) return null;
  if (await membership(env, inv.group_id, user.id)) return back(`/family/g/${inv.group_id}`);
  const v = values || { display_name: inv.display_name, adult: false };
  const err = (f) => errors.find((e) => e.field === f)?.msg;
  const title = bookTitle(inv.group_name);
  return page(env, {
    title: `Join ${title}`,
    user,
    status: errors.length ? 400 : 200,
    body: html`<div class="narrow">
      <h1>Join ${title}</h1>
      <p class="sub">${inv.inviter ? `${inv.inviter} invited you` : "You've been invited"}${inv.role === 'admin' ? ' as an admin' : ''}.</p>
      ${errorList(errors)}
      <form method="post" action="/family/invites/${inv.id}" novalidate>
        ${field({ id: 'display_name', label: 'Your name in this family', value: v.display_name, autocomplete: 'given-name', max: 30, hint: 'How your family will see you. Change it if you like.', error: err('display_name') })}
        ${adultTick(v.adult, err('adult'))}
        <p class="note">By joining you agree to our <a href="${env.SITE_URL}/family-terms/">family terms</a>. Our <a href="${env.SITE_URL}/privacy-and-terms/#families">privacy notice</a> explains how we look after your family's information.</p>
        <button class="btn btn-green" type="submit">Join the family</button>
      </form>
      <form method="post" action="/family/invites/${inv.id}/decline"><button class="btn btn-ghost btn-sm" type="submit">No thanks</button></form>
    </div>`,
  });
}

export async function postAccept(request, env, user, inviteId, form) {
  const inv = await openInviteFor(env, user, inviteId);
  if (!inv) return null;
  if (await membership(env, inv.group_id, user.id)) return back(`/family/g/${inv.group_id}`);
  const values = { display_name: clean(form.get('display_name'), 30), adult: form.get('adult') === 'yes' };
  const errors = [];
  if (!validPersonName(values.display_name)) errors.push({ field: 'display_name', msg: 'Enter your name, up to 30 characters' });
  if (!values.adult) errors.push({ field: 'adult', msg: 'Tick to confirm you\'re 18 or over' });
  if (!errors.length && (await groupsFor(env, user.id)).length >= MAX_GROUPS_PER_PERSON) {
    errors.push({ field: 'display_name', msg: `You're already in ${MAX_GROUPS_PER_PERSON} family groups. Leave one first.` });
  }
  if (errors.length) return getAccept(request, env, user, inviteId, { values, errors });
  const t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO family_members (group_id, user_id, display_name, role, adult_confirmed_at, joined_at, terms_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .bind(inv.group_id, user.id, values.display_name, inv.role === 'admin' ? 'admin' : 'member', t, t, FAMILY_TERMS_VERSION),
    env.DB.prepare('UPDATE family_invites SET accepted_at = ? WHERE id = ?').bind(t, inv.id),
  ]);
  await audit(env, user.id, 'family.joined', inv.group_id, { invite: inv.id });
  return back(`/family/g/${inv.group_id}`, 'joined');
}

export async function postDecline(request, env, user, inviteId) {
  const inv = await openInviteFor(env, user, inviteId);
  if (!inv) return null;
  await env.DB.prepare('UPDATE family_invites SET revoked_at = ? WHERE id = ?').bind(now(), inv.id).run();
  await audit(env, user.id, 'family.invite_declined', inv.group_id, { invite: inv.id });
  return back('/family');
}

// ---------- running the group ----------

export async function postMemberAction(request, env, user, groupId, memberId, action, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin' || memberId === user.id) return back(`/family/g/${groupId}/people`);
  const target = await membership(env, groupId, memberId);
  if (!target || isChild(target)) return back(`/family/g/${groupId}/people`);
  if (action === 'role') {
    const role = form.get('role') === 'admin' ? 'admin' : 'member';
    await env.DB.prepare('UPDATE family_members SET role = ? WHERE group_id = ? AND user_id = ?').bind(role, groupId, memberId).run();
    await audit(env, user.id, 'family.role', groupId, { member: memberId, role });
    return back(`/family/g/${groupId}/people`, 'role');
  }
  await dropMemberPhoto(env, groupId, memberId);
  await env.DB.prepare('DELETE FROM family_members WHERE group_id = ? AND user_id = ?').bind(groupId, memberId).run();
  await env.DB.prepare('DELETE FROM favourites WHERE user_id = ? AND recipe_id IN (SELECT id FROM recipes WHERE group_id = ?)').bind(memberId, groupId).run();
  await audit(env, user.id, 'family.removed', groupId, { member: memberId });
  return back(`/family/g/${groupId}/people`, 'removed');
}

export async function postMyName(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (isChild(me)) return back(`/family/g/${groupId}/people`);
  const name = clean(form.get('display_name'), 30);
  if (!validPersonName(name)) return peoplePage(request, env, user, groupId, { errors: [{ field: 'my-name', msg: 'Enter your name, up to 30 characters' }] });
  await env.DB.prepare('UPDATE family_members SET display_name = ? WHERE group_id = ? AND user_id = ?').bind(name, groupId, user.id).run();
  return back(`/family/g/${groupId}/people`, 'name');
}

export async function postArea(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  const setup = form.get('setup') === '1';
  const error = await saveArea(env, groupId, form);
  if (error) return peoplePage(request, env, user, groupId, { values: { area: String(form.get('area') || '').slice(0, 8), miles: form.get('miles') }, areaError: error, status: 400, setup });
  await audit(env, user.id, 'family.area', groupId);
  if (setup) return back(`/family/g/${groupId}/people?setup=1&done=area#step-area`);
  return back(`/family/g/${groupId}/people?done=area#fold-area`);
}

export async function postRename(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  const name = cleanFamilyName(form.get('family_name'));
  if (!name || !validFamilyName(name)) {
    return peoplePage(request, env, user, groupId, { values: { family_name: name }, errors: [{ field: 'family_name', msg: 'Use letters, spaces, hyphens and apostrophes only, up to 40 characters' }] });
  }
  await env.DB.prepare('UPDATE family_groups SET name = ?, updated_at = ? WHERE id = ?').bind(name, now(), groupId).run();
  await audit(env, user.id, 'family.renamed', groupId);
  return back(`/family/g/${groupId}/people`, 'renamed');
}

export async function deleteGroup(env, user, groupId) {
  await deleteGroupPhotos(env, groupId).catch((e) => console.error('photo clean-up failed', groupId, e));
  await deleteGroupChildren(env, groupId);
  await env.DB.prepare('DELETE FROM family_groups WHERE id = ?').bind(groupId).run(); // members, invites and recipes go with it
  await audit(env, user?.id ?? null, 'family.deleted', groupId);
}

export async function postDeleteGroup(request, env, user, groupId, form) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (me.role !== 'admin') return back(`/family/g/${groupId}/people`);
  if (form.get('confirm') !== 'yes') return peoplePage(request, env, user, groupId, { errors: [{ field: 'confirm', msg: 'Tick the box to confirm you want to delete the group' }] });
  await deleteGroup(env, user, groupId);
  return back('/family', 'deleted');
}

export async function postLeave(request, env, user, groupId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (isChild(me)) return back(`/family/g/${groupId}/people`);
  const members = await membersOf(env, groupId);
  if (members.length === 1) {
    await deleteGroup(env, user, groupId);
    return back('/family', 'deleted');
  }
  if (me.role === 'admin' && countAdmins(members) === 1) {
    return peoplePage(request, env, user, groupId, { errors: [{ field: 'leave-h', msg: "You're the only admin. Make someone else an admin first, then you can leave." }] });
  }
  await dropMemberPhoto(env, groupId, user.id);
  await env.DB.prepare('DELETE FROM family_members WHERE group_id = ? AND user_id = ?').bind(groupId, user.id).run();
  await env.DB.prepare('DELETE FROM favourites WHERE user_id = ? AND recipe_id IN (SELECT id FROM recipes WHERE group_id = ?)').bind(user.id, groupId).run();
  await audit(env, user.id, 'family.left', groupId);
  return back('/family', 'left');
}

// ---------- routing ----------

const ID = '([A-Za-z0-9_-]{10,40})';
export async function routeFamily(request, env, user, url, path, method, form, needUser) {
  if (path === '/family/join' || path.startsWith('/family/join/')) {
    const m = path.match(/^\/family\/join\/([A-Za-z0-9_-]{20,60})$/);
    return m && method === 'GET' ? joinLink(request, env, user, m[1]) : null;
  }
  if (path === '/family/share' && method === 'GET') return sharePage(request, env, user, url);
  if (!user) return needUser();
  if (path === '/family' && method === 'GET') return familyHome(request, env, user, url);
  if (path === '/family/new') return method === 'GET' ? getNewGroup(request, env, user) : postNewGroup(request, env, user, form);
  let m;
  if ((m = path.match(new RegExp(`^/family/invites/${ID}(?:/(decline))?$`)))) {
    if (method === 'GET' && !m[2]) return getAccept(request, env, user, m[1]);
    if (method === 'POST' && !m[2]) return postAccept(request, env, user, m[1], form);
    if (method === 'POST' && m[2] === 'decline') return postDecline(request, env, user, m[1]);
    return null;
  }
  // Paused by Roots & Pantry staff (Admin → Families): members see why; they can still download their book, leave or delete it.
  if ((m = path.match(new RegExp(`^/family/g/${ID}(/.*)?$`))) && !/^\/(download\.(html|json)|leave|delete)$/.test(m[2] || '')) {
    const p = await env.DB.prepare('SELECT g.name, g.paused_reason FROM family_groups g JOIN family_members f ON f.group_id = g.id WHERE g.id = ? AND f.user_id = ? AND g.paused_at IS NOT NULL').bind(m[1], user.id).first();
    if (p) return notice(env, user, `${bookTitle(p.name)} is paused`, html`<p>Roots &amp; Pantry has paused this family book for now, so it can't be used.</p><p><b>Why:</b> ${p.paused_reason}</p><p>Nothing has been deleted. The family's admins have had an email about it; reply to that email or write to hello@rootsandpantry.co.uk with any questions.</p><p><a href="/family/g/${m[1]}/download.html">Download our recipes</a></p>`, 403);
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}$`))) && method === 'GET') return familyHomePage(request, env, user, m[1], url);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/people$`))) && method === 'GET') return peoplePage(request, env, user, m[1], { url });
  if ((m = path.match(new RegExp(`^/family/g/${ID}/photos$`))) && method === 'GET') return photosPage(env, user, m[1], url);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/welcome$`)))) {
    const me = await membership(env, m[1], user.id);
    if (!me) return null;
    if (method === 'POST') return postWelcome(env, user, me, m[1]);
    if (method !== 'GET') return null;
    if (!isChild(me)) return back(`/family/g/${m[1]}`);
    return famPage(env, user, me, { title: 'Welcome', body: welcomeBody(env, me, `/family/g/${m[1]}`) });
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/members/${ID}/photo$`))) && method === 'GET') return memberPhoto(env, await membership(env, m[1], user.id), m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/photos/${ID}$`))) && method === 'GET') return homePhoto(env, await membership(env, m[1], user.id), m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/phone$`))) && method === 'GET') return phonePage(request, env, user, m[1]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/download\\.(html|json)$`))) && method === 'GET') return familyDownload(env, user, m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/favourites$`))) && method === 'GET') return favouritesPage(request, env, user, m[1]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/deals$`))) && method === 'GET') return dealsPage(request, env, user, m[1], url);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/deals/${ID}/go$`))) && method === 'GET') return goToShop(env, user, m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/offers/${ID}/go$`))) && method === 'GET') return goToOffer(env, user, m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/deals/${ID}/stat$`))) && method === 'POST') return postDealStat(env, user, m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/deals/${ID}/till$`))) && method === 'GET') return tillPage(request, env, user, m[1], m[2]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/list$`))) && method === 'GET') return listPage(request, env, user, m[1], url);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/list/(add|clear-done|empty)$`))) && method === 'POST') {
    return m[2] === 'add' ? postAddItem(request, env, user, m[1], form) : postClear(request, env, user, m[1], m[2] === 'empty' ? 'empty' : 'done');
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/list/${ID}/(tick|remove)$`))) && method === 'POST') return postItemAction(request, env, user, m[1], m[2], m[3]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/add$`)))) return method === 'GET' ? getAdd(request, env, user, m[1], url) : postAdd(request, env, user, m[1], form);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/r/${ID}(?:/(photo|delete|edit|fav|list))?$`)))) {
    const [, gid, rid, act] = m;
    if (act === 'fav') return method === 'POST' ? postFav(request, env, user, gid, rid, form) : null;
    if (act === 'list') return method === 'POST' ? postRecipeToList(request, env, user, gid, rid, form) : null;
    if (act === 'edit') return method === 'GET' ? getEdit(request, env, user, gid, rid) : postEdit(request, env, user, gid, rid, form);
    if (method === 'GET' && !act) return recipePage(request, env, user, gid, rid, url);
    if (method === 'GET' && act === 'photo') return recipePhoto(request, env, user, gid, rid);
    if (method === 'POST' && act === 'delete') return postDeleteRecipe(request, env, user, gid, rid);
    return null;
  }
  if (method !== 'POST') return null;
  if ((m = path.match(new RegExp(`^/family/g/${ID}/(children|kids-link)$`))) || (m = path.match(new RegExp(`^/family/g/${ID}/children/${ID}(?:/(remove))?$`)))) {
    const gid = m[1];
    const me = await membership(env, gid, user.id);
    if (!me) return null;
    if (path.endsWith('/kids-link')) return postNewKidsLink(env, user, me, gid);
    if (path.endsWith('/children')) return postAddChild(env, user, me, gid, form, { rerender: (kidForm) => peoplePage(request, env, user, gid, { kidForm }) });
    return m[3] === 'remove' ? postRemoveChild(env, user, me, gid, m[2]) : postUpdateChild(env, user, me, gid, m[2], form);
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/(?:colour|categories/(add|remove)|photos|photos/${ID}(?:/(remove))?|members/${ID}/photo)$`)))) {
    const gid = m[1];
    const me = await membership(env, gid, user.id);
    if (!me) return null;
    if (path.endsWith('/colour')) return postColour(env, user, me, gid, form);
    if (m[2]) return postCategory(env, user, me, gid, form, m[2]);
    if (path.endsWith('/photos')) return postHomePhotos(env, user, me, gid, form);
    if (m[5]) return postMemberPhoto(env, user, me, gid, m[5], form);
    return postHomePhotoAction(env, user, me, gid, m[3], m[4] || 'caption', form);
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/tell$`)))) {
    const me = await membership(env, m[1], user.id);
    return me ? postTellGrownup(request, env, user, me, m[1], form) : null;
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/(invite|me|rename|leave|delete|area)$`)))) {
    const [, gid, act] = m;
    if (act === 'area') return postArea(request, env, user, gid, form);
    if (act === 'invite') return postInvite(request, env, user, gid, form);
    if (act === 'me') return postMyName(request, env, user, gid, form);
    if (act === 'rename') return postRename(request, env, user, gid, form);
    if (act === 'leave') return postLeave(request, env, user, gid);
    if (act === 'delete') return postDeleteGroup(request, env, user, gid, form);
  }
  if ((m = path.match(new RegExp(`^/family/g/${ID}/invites/${ID}/(resend|cancel)$`)))) return postInviteAction(request, env, user, m[1], m[2], m[3]);
  if ((m = path.match(new RegExp(`^/family/g/${ID}/members/${ID}/(role|remove)$`)))) return postMemberAction(request, env, user, m[1], m[2], m[3], form);
  return null;
}

// ---------- adding recipes from a phone ----------
// The installed app (Android) and an iPhone Shortcut both open /family/share?url=…
// We find the link, pick the family (or ask which), and show the Add page with the link filled in.
// Nothing is saved until the person taps "Add recipe" (a normal same-origin POST).

export const sharedLink = (url) => {
  const all = ['url', 'text', 'title'].map((k) => url.searchParams.get(k) || '').join(' ');
  const found = all.match(/https?:\/\/[^\s"'<>]+/);
  return found && found[0].length <= 2000 ? found[0].replace(/[).,;!]+$/, '') : '';
};

async function sharePage(request, env, user, url) {
  const link = sharedLink(url);
  const enc = link ? `?url=${encodeURIComponent(link)}` : '';
  if (!user) {
    const next = link ? `/family/share${enc}` : '/family';
    return new Response(null, { status: 303, headers: { Location: `/signin?next=${encodeURIComponent(next)}`, 'Cache-Control': 'no-store' } });
  }
  const groups = (await groupsFor(env, user.id));
  if (!groups.length) return back('/family');
  if (groups.length === 1) return back(`/family/g/${groups[0].id}/add${enc ? `${enc}&shared=1` : '?shared=1'}`);
  return page(env, {
    title: 'Which family?', user,
    head: raw('<link rel="stylesheet" href="/family.css" />'),
    body: html`<div class="wrap pagehead">
      <h1>Add it to which family?</h1>
      ${link ? html`<p class="sub">You shared <span class="sharedlink">${link}</span></p>` : html`<p class="sub">We couldn't find a link in what you shared. Pick a family and paste it in.</p>`}
      <ul class="rows pickfam">${groups.map((g) => html`<li><a class="btn btn-ghost" href="/family/g/${g.id}/add${enc ? `${enc}&shared=1` : '?shared=1'}">${bookTitle(g.name)}</a></li>`)}</ul>
    </div>`,
  });
}

async function phonePage(request, env, user, groupId) {
  const me = await membership(env, groupId, user.id);
  if (!me) return null;
  if (isChild(me)) return back(`/family/g/${groupId}`);
  const shortcutUrl = `${env.APP_URL}/family/share?url=`;
  return famPage(env, user, me, {
    title: 'Add recipes from your phone',
    active: 'phone',
    head: raw('<script src="/copy.js" defer></script>'),
    body: html`<div class="wrap pagehead phonehelp">
      <h1>Add recipes from your phone</h1>
      <p class="sub">Set this up once. Then any recipe you find online is two taps from the family book.</p>

      <section class="panel" aria-labelledby="android-h">
        <h2 id="android-h">Android</h2>
        <ol>
          <li>Open <b>${env.APP_URL.replace('https://', '')}</b> in Chrome and sign in.</li>
          <li>Tap the <b>⋮</b> menu, then <b>Install and create shortcut</b>, then <b>Install</b> (not <b>Create shortcut</b>, which won't appear in the Share menu). (Some phones say <b>Add to Home screen</b> or <b>Install app</b> instead.)</li>
          <li>Next time you're on a recipe, tap <b>Share</b> and pick <b>Roots &amp; Pantry</b>.</li>
          <li>Check the link, then tap <b>Add recipe</b>.</li>
        </ol>
      </section>

      <section class="panel" aria-labelledby="iphone-h">
        <h2 id="iphone-h">iPhone</h2>
        <p>iPhones don't let websites appear in the Share menu, so you make a Shortcut instead. Sign in once in <b>Safari</b> first.</p>
        <ol>
          <li>Open the <b>Shortcuts</b> app and tap <b>+</b>. Name it <b>Add to Roots &amp; Pantry</b>.</li>
          <li>Tap the <b>ⓘ</b> button and turn on <b>Show in Share Sheet</b>. Set it to receive <b>URLs</b> and <b>Safari web pages</b>.</li>
          <li>Add the action <b>Get URLs from Input</b>.</li>
          <li>Add <b>Get Item from List</b> and set it to <b>First Item</b>.</li>
          <li>Add <b>URL Encode</b>.</li>
          <li>Add <b>Text</b>, paste in the address below, and put the <b>URL Encoded Text</b> variable straight after it.</li>
          <li>Add <b>Open URLs</b>, then tap <b>Done</b>.</li>
          <li>Next time you're on a recipe, tap <b>Share</b>, then <b>Add to Roots &amp; Pantry</b>, and tap <b>Add recipe</b>.</li>
        </ol>
        <div class="field">
          <label for="shortcut-url">Address for the Shortcut</label>
          <input id="shortcut-url" type="text" readonly value="${shortcutUrl}" />
        </div>
        <p><button type="button" class="btn btn-ghost" data-copy="shortcut-url">Copy the address</button> <span class="note" data-copied hidden role="status">Copied</span></p>
      </section>

      <section class="panel" aria-labelledby="pc-h">
        <h2 id="pc-h">On a computer</h2>
        <p>Copy the recipe's web address, then go to <a href="/family/g/${groupId}/add">Add a recipe</a> and paste it in.</p>
      </section>
    </div>`,
  });
}
