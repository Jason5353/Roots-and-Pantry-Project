// Your account: download your data, download a family's recipes, delete your account,
// and the daily clean-up of accounts nobody has used for 2 years (warning email 30 days before).
import { html, raw, now } from './util.js';
import { page } from './layout.js';
import { sendEmail, audit } from './services.js';
import { groupsFor, membership, membersOf, deleteGroup, bookTitle } from './family.js';
import { isChild } from './children.js';
import { dropMemberPhoto } from './familylook.js';

const DAY = 86400;
export const INACTIVE_DAYS = 730;      // 2 years without signing in
export const WARNING_DAYS = 30;        // warning email this long before
export const INACTIVE_WARN_HOUR_UTC = 10;
export const INACTIVE_DELETE_HOUR_UTC = 11;
const WARN_PER_RUN = 15;               // the free plan allows 50 D1 queries per invocation
const DELETE_PER_RUN = 3;

const back = (path) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } });
const isStaff = (u) => u.role === 'owner' || u.role === 'moderator';
const ukDate = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });

// What deleting this person's account does to each family they're in.
// leave = they leave; delete = they're the only grown-up, so the family goes (children included);
// blocked = they're the only admin and other grown-ups remain.
async function familyPlan(env, userId) {
  const groups = await groupsFor(env, userId);
  const plan = [];
  for (const g of groups) {
    const members = await membersOf(env, g.id);
    const grownUps = members.filter((m) => !isChild(m));
    const others = grownUps.filter((m) => m.user_id !== userId);
    const children = members.length - grownUps.length;
    let action = 'leave';
    if (!others.length) action = 'delete';
    else if (g.role === 'admin' && !others.some((m) => m.role === 'admin')) action = 'blocked';
    plan.push({ id: g.id, name: g.name, action, others, children });
  }
  return plan;
}

// Remove a grown-up's account everywhere. handover: make another grown-up admin where they were the only one
// (used by the inactive clean-up; a person deleting their own account must choose a new admin first).
export async function removeAccount(env, userId, actorId, { handover = false } = {}) {
  const plan = await familyPlan(env, userId);
  for (const g of plan) {
    if (g.action === 'delete') {
      await deleteGroup(env, { id: actorId }, g.id);
      continue;
    }
    if (g.action === 'blocked') {
      if (!handover) return { ok: false, reason: 'admin', group: g };
      const next = [...g.others].sort((a, b) => a.joined_at - b.joined_at)[0]; // the longest-standing grown-up
      await env.DB.prepare("UPDATE family_members SET role = 'admin' WHERE group_id = ? AND user_id = ?").bind(g.id, next.user_id).run();
      await audit(env, actorId, 'family.admin_handover', g.id, { to: next.user_id });
    }
    await dropMemberPhoto(env, g.id, userId);
  }
  const u = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  // Memberships, sessions and hearts go with the user row; recipes, list items and photos they added stay with the family.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(u?.email || ''),
    env.DB.prepare("DELETE FROM users WHERE id = ? AND role != 'child'").bind(userId),
  ]);
  await audit(env, actorId, 'account.deleted', userId, { families: plan.map((g) => `${g.id}:${g.action}`).join(',') });
  return { ok: true, plan };
}

// Remove a child account (also used by the Family page): their personal photo goes too; recipes stay.
export async function removeChild(env, groupId, childId) {
  await dropMemberPhoto(env, groupId, childId);
  await env.DB.prepare("DELETE FROM users WHERE id = ? AND role = 'child'").bind(childId).run();
}

// ---------- the account page ----------

export async function accountPage(request, env, user, { errors = [], status = 200 } = {}) {
  if (!user || user.role === 'child') return null;
  const plan = await familyPlan(env, user.id);
  const blockedBy = isStaff(user) ? 'staff' : user.is_producer ? 'producer' : plan.find((g) => g.action === 'blocked') ? 'admin' : '';
  const err = errors[0]?.msg;
  const line = (g) => {
    if (g.action === 'delete') return html`<li><b>${bookTitle(g.name)}</b>: you're the only grown-up, so the whole book is deleted: its recipes, photos and shopping list${g.children ? html`, and ${g.children} child ${g.children === 1 ? 'account' : 'accounts'}` : ''}.</li>`;
    if (g.action === 'blocked') return html`<li><b>${bookTitle(g.name)}</b>: you're the only admin. <a href="/family/g/${g.id}/people">Make someone else an admin</a> first, or delete the family.</li>`;
    return html`<li><b>${bookTitle(g.name)}</b>: you leave. Recipes you added stay in the book with your name.</li>`;
  };
  return page(env, {
    title: 'Your account',
    user,
    status,
    body: html`<div class="narrow account">
      <h1>Your account</h1>
      <p class="sub">Signed in as ${user.email}.</p>

      <section class="panel" aria-labelledby="dl-h">
        <h2 id="dl-h">Download your information</h2>
        <p>Everything we hold about you, as a file you can open in any text editor or import elsewhere: your account, your families, the recipes, photos and list items you added, your favourites and the record of what you've done.</p>
        <p><a class="btn btn-ghost" href="/account/my-data.json" download>Download my information (JSON)</a></p>
        ${plan.length ? html`<p>To keep a copy of a family's recipes, download the book:</p>
        <ul class="dl-list">${plan.map((g) => html`<li>${bookTitle(g.name)}: <a href="/family/g/${g.id}/download.html" download>readable copy (HTML)</a> · <a href="/family/g/${g.id}/download.json" download>data file (JSON)</a></li>`)}</ul>
        <p class="note">Recipe photos and family photos aren't in the download.</p>` : ''}
      </section>

      <section class="panel" aria-labelledby="del-h">
        <h2 id="del-h">Delete your account</h2>
        ${blockedBy === 'staff' ? html`<p>You're part of the Roots &amp; Pantry team. Ask the owner to remove you from the team first.</p>`
          : blockedBy === 'producer' ? html`<p>You have a producer listing. Email <a href="mailto:hello@rootsandpantry.co.uk">hello@rootsandpantry.co.uk</a> and we'll remove the listing and your account together.</p>`
          : html`<p>This deletes your account straight away. You can't undo it, but you can always sign up again.</p>
            ${plan.length ? html`<p>What happens to your families:</p><ul>${plan.map(line)}</ul>` : ''}
            ${blockedBy === 'admin' ? '' : html`<form method="post" action="/account/delete" novalidate>
              ${err ? html`<p class="error" id="confirm-err">${err}</p>` : ''}
              <div class="check"><input type="checkbox" id="confirm" name="confirm" value="yes" ${err ? raw('aria-invalid="true" aria-describedby="confirm-err"') : ''} />
                <label for="confirm">I understand my account will be deleted${plan.some((g) => g.action === 'delete') ? ', along with the family books listed above' : ''}</label></div>
              <button class="btn btn-red" type="submit">Delete my account</button>
            </form>`}`}
      </section>
    </div>`,
  });
}

export async function postDeleteAccount(request, env, user, form) {
  if (!user || user.role === 'child') return null;
  if (form.get('confirm') !== 'yes') return accountPage(request, env, user, { status: 400, errors: [{ field: 'confirm', msg: 'Tick the box to confirm you want to delete your account' }] });
  if (isStaff(user) || user.is_producer) return back('/account');
  const r = await removeAccount(env, user.id, user.id);
  if (!r.ok) return back('/account');
  await sendEmail(env, {
    to: user.email,
    subject: 'Your Roots & Pantry account has been deleted',
    text: `Hello,\n\nYour Roots & Pantry account (${user.email}) has been deleted, as you asked.${r.plan.some((g) => g.action === 'delete') ? `\n\nThese family books were deleted with it, because you were the only grown-up: ${r.plan.filter((g) => g.action === 'delete').map((g) => bookTitle(g.name)).join(', ')}.` : ''}\n\nCopies in our database backups are deleted within 30 days.\n\nIf you didn't ask for this, reply to this email straight away.\n\nRoots & Pantry\nhello@rootsandpantry.co.uk`,
  });
  return new Response(null, { status: 303, headers: { Location: '/account/deleted', 'Set-Cookie': '__Host-rp_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0', 'Cache-Control': 'no-store' } });
}

export const deletedPage = (env) => page(env, {
  title: 'Account deleted',
  body: html`<div class="narrow"><h1>Your account has been deleted</h1>
    <p>We've sent a confirmation to your email address. Copies in our database backups are deleted within 30 days.</p>
    <p><a class="btn btn-ghost" href="${env.SITE_URL}">Back to Roots &amp; Pantry</a></p></div>`,
});

// ---------- downloads ----------

const json = (data, filename) => new Response(JSON.stringify(data, null, 2), {
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
});
const iso = (t) => (t ? new Date(t * 1000).toISOString() : null);
const list = (s) => { try { return JSON.parse(s || '[]'); } catch { return []; } };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family';

export async function myData(env, user) {
  if (!user || user.role === 'child') return null;
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then((r) => r.results);
  const [account, families, recipes, favourites, items, photos, invites, activity] = await Promise.all([
    env.DB.prepare('SELECT email, created_at, last_login_at FROM users WHERE id = ?').bind(user.id).first(),
    q('SELECT g.name, m.display_name, m.role, m.joined_at, m.terms_version FROM family_members m JOIN family_groups g ON g.id = m.group_id WHERE m.user_id = ?', user.id),
    q('SELECT r.title, g.name AS family, r.category, r.source_name, r.source_url, r.note, r.created_at FROM recipes r JOIN family_groups g ON g.id = r.group_id WHERE r.added_by = ? ORDER BY r.created_at', user.id),
    q('SELECT r.title, g.name AS family, f.created_at FROM favourites f JOIN recipes r ON r.id = f.recipe_id JOIN family_groups g ON g.id = r.group_id WHERE f.user_id = ?', user.id),
    q('SELECT l.text, g.name AS family, l.done, l.created_at FROM list_items l JOIN family_groups g ON g.id = l.group_id WHERE l.added_by = ?', user.id),
    q('SELECT p.caption, g.name AS family, p.created_at FROM family_photos p JOIN family_groups g ON g.id = p.group_id WHERE p.added_by = ?', user.id),
    q('SELECT i.display_name, i.email, g.name AS family, i.created_at, i.accepted_at, i.revoked_at FROM family_invites i JOIN family_groups g ON g.id = i.group_id WHERE i.invited_by = ?', user.id),
    q('SELECT action, created_at FROM audit_log WHERE actor_id = ? ORDER BY created_at', user.id),
  ]);
  const stamp = (rows, ...keys) => rows.map((r) => { const o = { ...r }; for (const k of keys) o[k] = iso(o[k]); return o; });
  return json({
    exported_at: iso(now()),
    about: 'Everything Roots & Pantry holds about you. Photos themselves are not included: they stay in the family book.',
    account: { email: account.email, created_at: iso(account.created_at), last_signed_in: iso(account.last_login_at) },
    families: stamp(families, 'joined_at'),
    recipes_you_added: stamp(recipes, 'created_at'),
    your_favourites: stamp(favourites, 'created_at'),
    shopping_list_items_you_added: stamp(items, 'created_at'),
    home_page_photos_you_added: stamp(photos, 'created_at'),
    invitations_you_sent: stamp(invites, 'created_at', 'accepted_at', 'revoked_at'),
    activity: stamp(activity, 'created_at'),
  }, 'roots-and-pantry-my-information.json');
}

async function bookRecipes(env, groupId) {
  return env.DB.prepare('SELECT title, description, category, serves, prep_mins, cook_mins, ingredients, steps, source_name, source_url, note, added_by_name, created_at FROM recipes WHERE group_id = ? ORDER BY title COLLATE NOCASE').bind(groupId).all().then((r) => r.results);
}

export async function familyDownload(env, user, groupId, kind) {
  const me = await membership(env, groupId, user.id);
  if (!me || isChild(me)) return null;
  const recipes = await bookRecipes(env, groupId);
  const title = bookTitle(me.name);
  const file = `${slug(me.name)}-family-recipes`;
  if (kind === 'json') {
    return json({
      book: title,
      exported_at: iso(now()),
      recipes: recipes.map((r) => ({ ...r, ingredients: list(r.ingredients), steps: list(r.steps), created_at: iso(r.created_at) })),
    }, `${file}.json`);
  }
  const mins = (r) => [r.prep_mins && `Prep ${r.prep_mins} min`, r.cook_mins && `Cook ${r.cook_mins} min`, r.serves && `Serves ${r.serves}`].filter(Boolean).join(' · ');
  const lines = (arr, tag) => {
    const out = [];
    let open = null;
    for (const l of list(arr)) {
      if (l.startsWith('#')) { out.push(html`<h4>${l.replace(/^#+\s*/, '')}</h4>`); continue; }
      out.push(html`<li>${l}</li>`);
      open = tag;
    }
    return open ? html`<${raw(tag)}>${out}</${raw(tag)}>` : out;
  };
  const doc = html`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:2rem auto;padding:0 1rem;color:#1E2A4A}h1{font-family:Arial,sans-serif}article{border-top:2px solid #1E2A4A;padding-top:1rem;margin-top:2rem;break-inside:avoid-page}h2{font-family:Arial,sans-serif;margin:.2rem 0}.meta{color:#4A5268;font-size:14px}a{color:#1E2A4A}</style>
</head><body><h1>${title}</h1><p class="meta">${recipes.length} ${recipes.length === 1 ? 'recipe' : 'recipes'}, downloaded from Roots &amp; Pantry on ${ukDate(now())}. Photos aren't included.</p>
${recipes.map((r) => html`<article><h2>${r.title}</h2>
<p class="meta">${r.category}${mins(r) ? ` · ${mins(r)}` : ''} · added by ${r.added_by_name}</p>
${r.description ? html`<p>${r.description}</p>` : ''}${r.note ? html`<p><i>${r.note}</i></p>` : ''}
<h3>Ingredients</h3>${lines(r.ingredients, 'ul')}<h3>Method</h3>${lines(r.steps, 'ol')}
<p class="meta">From ${r.source_url ? html`<a href="${r.source_url}">${r.source_name}</a>` : r.source_name}</p></article>`)}
</body></html>`;
  // A standalone file for the person's own computer: its one <style> block never runs inside the app.
  return new Response(String(doc), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}.html"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' } });
}

// ---------- accounts nobody has used for 2 years ----------

const lastUsed = 'COALESCE(u.last_login_at, u.created_at)';
// Grown-ups with a producer listing and the R&P team are never removed automatically.
const KEEP = "u.role NOT IN ('owner', 'moderator') AND NOT EXISTS (SELECT 1 FROM producers p WHERE p.user_id = u.id)";

// Who to tell about a child: the grown-up who added them, else the family's admins.
async function grownUpsFor(env, childId) {
  return env.DB.prepare(`SELECT u.email, g.name AS family, c.display_name AS child FROM family_members c
    JOIN family_groups g ON g.id = c.group_id
    JOIN family_members a ON a.group_id = c.group_id AND (a.user_id = c.parent_id OR (a.role = 'admin' AND NOT EXISTS (SELECT 1 FROM family_members p WHERE p.group_id = c.group_id AND p.user_id = c.parent_id)))
    JOIN users u ON u.id = a.user_id AND u.role != 'child'
    WHERE c.user_id = ?`).bind(childId).all().then((r) => r.results);
}

export async function warnInactive(env, t = now()) {
  const due = await env.DB.prepare(`SELECT u.id, u.email, u.role FROM users u
    WHERE ${KEEP} AND u.inactive_warned_at IS NULL AND ${lastUsed} < ? LIMIT ?`).bind(t - (INACTIVE_DAYS - WARNING_DAYS) * DAY, WARN_PER_RUN).all().then((r) => r.results);
  const when = ukDate(t + WARNING_DAYS * DAY);
  const signin = `${env.APP_URL}/signin`;
  for (const u of due) {
    if (u.role === 'child') {
      for (const g of await grownUpsFor(env, u.id)) {
        await sendEmail(env, {
          to: g.email,
          subject: `${g.child}'s Roots & Pantry account will be removed on ${when}`,
          text: `Hello,\n\n${g.child} hasn't signed in to ${bookTitle(g.family)} for nearly 2 years, so we'll remove their child account on ${when}.\n\nTo keep it, ${g.child} just needs to sign in once before then with their picture and PIN, using your family's child sign-in link (on the Family page).\n\nIf the account goes, the recipes ${g.child} added stay in the family book.\n\nRoots & Pantry\nhello@rootsandpantry.co.uk`,
        });
      }
    } else {
      await sendEmail(env, {
        to: u.email,
        subject: `Your Roots & Pantry account will be deleted on ${when}`,
        text: `Hello,\n\nYou haven't signed in to Roots & Pantry for nearly 2 years, so we'll delete your account on ${when}. We don't keep information longer than we need it.\n\nTo keep your account, just sign in before then: ${signin}\n\nIf it goes: you'll leave your family books, and any family book where you're the only grown-up is deleted with its recipes and photos. To keep a copy first, sign in and choose "Your account", then download the book.\n\nRoots & Pantry\nhello@rootsandpantry.co.uk`,
      });
    }
    await env.DB.prepare('UPDATE users SET inactive_warned_at = ? WHERE id = ?').bind(t, u.id).run();
  }
  return due.length;
}

export async function deleteInactive(env, t = now()) {
  const due = await env.DB.prepare(`SELECT u.id, u.role, (SELECT group_id FROM family_members WHERE user_id = u.id LIMIT 1) AS group_id FROM users u
    WHERE ${KEEP} AND u.inactive_warned_at IS NOT NULL AND u.inactive_warned_at < ? AND ${lastUsed} < ? LIMIT ?`)
    .bind(t - WARNING_DAYS * DAY, t - (INACTIVE_DAYS - WARNING_DAYS) * DAY, DELETE_PER_RUN).all().then((r) => r.results);
  for (const u of due) {
    if (u.role === 'child') {
      if (u.group_id) await removeChild(env, u.group_id, u.id);
      else await env.DB.prepare("DELETE FROM users WHERE id = ? AND role = 'child'").bind(u.id).run();
      await audit(env, null, 'account.inactive_child_removed', u.id);
    } else {
      await removeAccount(env, u.id, null, { handover: true });
    }
  }
  return due.length;
}
