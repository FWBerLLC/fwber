#!/usr/bin/env node
/**
 * fwber production battery — consolidated, secret-free, self-contained.
 *
 * Consolidates the ad-hoc loop batteries (auth, two-user Pillar 5 flow,
 * economy, venue/group/burner lifecycles, guards, security boundaries)
 * into one runnable tool. Every run registers a FRESH pair of QA users
 * (@example.com), so no credentials live in this file and runs are
 * independent. Assertions check lifecycle STATE, not just status codes —
 * the /api catch-all answers `success: true` to unmatched mutations, so
 * status-only checks can false-positive (learned in HANDOFF cont. 20).
 *
 * Usage:
 *   node tools/battery/prod-battery.mjs [--base https://fwber.online]
 *
 * Env: FWBER_BASE_URL overrides the default base. Exit code 0 = all pass.
 * QA residue: each run adds 2 users (+ any rooms/events created). Prune
 * with the future admin QA-cleanup endpoint (IDEAS) — accounts are named
 * qa-battery-*@example.com for easy identification.
 */

const BASE = (process.env.FWBER_BASE_URL || 'https://fwber.online').replace(/\/$/, '');
const API = `${BASE}/api`;

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; failures.push(name); console.log(`FAIL ${name} ${extra}`); }
}

async function call(method, path, token, body) {
  const r = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch { /* non-JSON */ }
  return { status: r.status, data };
}

async function freshUser(tag, stamp) {
  const email = `qa-battery-${tag}-${stamp}@example.com`;
  const reg = await call('POST', '/auth/register', null, {
    name: `QA Battery ${tag}`, email, password: 'QaBattery!234',
    date_of_birth: '1995-01-01', gender: 'female',
  });
  const token = reg.data?.token || reg.data?.access_token;
  const me = token ? await call('GET', '/auth/me', token) : { data: null };
  return { token, id: me.data?.id || me.data?.user?.id, email };
}

const stamp = Date.now().toString(36);
console.log(`fwber prod battery @ ${BASE} (run ${stamp})`);

// ── Health + version ────────────────────────────────────────────────────────
const health = await call('GET', '/health', null);
check('api health ok', health.status === 200 && health.data?.status === 'ok', `got ${health.status}`);

// ── Fresh pair ──────────────────────────────────────────────────────────────
const A = await freshUser('a', stamp);
const B = await freshUser('b', stamp);
check('fresh pair registered', !!A.token && !!B.token && !!A.id && !!B.id, `A=${A.id} B=${B.id}`);
if (!A.token || !B.token) {
  console.log(`RESULT pass=${pass} fail=${fail} (aborting: no auth)`);
  process.exit(1);
}

// ── Dashboard functions ─────────────────────────────────────────────────────
for (const [name, path] of [
  ['dashboard stats', '/dashboard/stats'],
  ['matching questions', '/matching/questions'],
  ['premium status', '/premium/status'],
  ['wallet', '/wallet'],
  ['referrals summary', '/referrals/summary'],
  ['bulletin boards', '/bulletin-boards'],
  ['audio rooms list', '/audio-rooms'],
  ['venues list', '/venues'],
  ['events list', '/events'],
]) {
  const r = await call('GET', path, A.token);
  check(name, r.status === 200, `got ${r.status}`);
}

// ── Pillar 5 flow: silent interest -> mutual -> DM -> block -> 403 ─────────
const i1 = await call('POST', '/friends/interest', A.token, { friend_id: B.id });
check('one-way interest silent (not mutual)', i1.status < 300 && i1.data?.mutual !== true, `got ${i1.status}`);
const bFriendsBefore = await call('GET', '/friends', B.token);
check('target blind before mutual', !JSON.stringify(bFriendsBefore.data).includes(String(A.id)), '');
const tomb = await call('POST', '/friends/request', A.token, { friend_id: B.id });
check('legacy friend-request flow 410', tomb.status === 410, `got ${tomb.status}`);
const i2 = await call('POST', '/friends/interest', B.token, { friend_id: A.id });
check('mutual interest connects', i2.data?.mutual === true || i2.data?.connected === true, JSON.stringify(i2.data).slice(0, 90));
const dm = await call('POST', '/messages', A.token, { receiver_id: B.id, content: 'battery hello' });
check('DM between connections', dm.status === 200 || dm.status === 201, `got ${dm.status}`);
const blk = await call('POST', '/blocks', B.token, { blocked_id: A.id });
check('block records', blk.status === 200 || blk.status === 201, `got ${blk.status}`);
const dm2 = await call('POST', '/messages', A.token, { receiver_id: B.id, content: 'blocked?' });
check('DM while blocked 403', dm2.status === 403, `got ${dm2.status}`);

// ── Gamification: catalog, progress, unlock, level ──────────────────────────
// Unlocks run fire-and-forget after the triggering action, so poll briefly.
let ach = null;
for (let attempt = 0; attempt < 6; attempt++) {
  ach = await call('GET', '/achievements', A.token);
  const fm = ach.data?.achievements?.find((a) => a.slug === 'first_message');
  if (fm?.earned) break;
  await new Promise((r) => setTimeout(r, 700));
}
const achList = ach?.data?.achievements || [];
check('achievements catalog expanded (30)', ach?.status === 200 && achList.length >= 30, `got ${ach?.status} n=${achList.length}`);
check('first_message unlocked by DM', achList.find((a) => a.slug === 'first_message')?.earned === true, '');
const locked = achList.find((a) => a.slug === 'chatter_100');
check('locked achievement exposes progress', !!locked && locked.progress?.target === 100 && locked.progress?.current >= 1, JSON.stringify(locked?.progress));
check('level computed', (ach?.data?.level?.level || 0) >= 1 && typeof ach?.data?.xp === 'number', JSON.stringify(ach?.data?.level));
const notifs = await call('GET', '/notifications', A.token);
const notifList = notifs.data?.notifications || notifs.data || [];
check('unlock notification delivered', Array.isArray(notifList) && notifList.some((n) => String(n.title || '').includes('Achievement Unlocked')), `n=${Array.isArray(notifList) ? notifList.length : '?'}`);

// ── Journal lifecycle + its achievement ─────────────────────────────────────
const journal = await call('POST', '/journals', A.token, { title: `Battery Journal ${stamp}`, content: 'battery entry', visibility: 'private' });
const journalId = journal.data?.journal?.id;
check('journal create (state: id)', journal.status === 201 && !!journalId, `got ${journal.status}`);
if (journalId) {
  const list1 = await call('GET', '/journals', A.token);
  check('journal listed', (list1.data?.journals || []).some((j) => j.id === journalId), '');
  let journalAch = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    journalAch = await call('GET', '/achievements', A.token);
    if (journalAch.data?.achievements?.find((a) => a.slug === 'journal_entry')?.earned) break;
    await new Promise((r) => setTimeout(r, 700));
  }
  check('journal_entry unlocked by journaling', journalAch?.data?.achievements?.find((a) => a.slug === 'journal_entry')?.earned === true, '');
  check('journal delete', (await call('DELETE', `/journals/${journalId}`, A.token)).status === 200, '');
  const list2 = await call('GET', '/journals', A.token);
  check('journal gone after delete', !(list2.data?.journals || []).some((j) => j.id === journalId), '');
}

// ── Quests: catalog + accept/complete cycle ─────────────────────────────────
// Standing catalog is seeded by tools/migrations/2026-11-30-evergreen-quests.sql
// (the original seeds had all expired, leaving every user an empty board).
const quests = await call('GET', '/quests/active', A.token);
const questList = Array.isArray(quests.data) ? quests.data : [];
check('quests catalog non-empty', quests.status === 200 && questList.length > 0, `got ${quests.status} n=${questList.length}`);
const quest = questList[0];
if (quest?.id) {
  const balBeforeQ = Number((await call('GET', '/wallet', A.token)).data?.balance ?? NaN);
  const accept = await call('POST', `/quests/${quest.id}/accept`, A.token, {});
  check('quest accept -> active', accept.status === 200 && accept.data?.userQuest?.status === 'active', `got ${accept.status}`);
  const complete = await call('POST', `/quests/${quest.id}/complete`, A.token, {});
  const reward = Number(complete.data?.reward ?? NaN);
  check('quest complete pays reward', complete.status === 200 && complete.data?.success === true && reward > 0, `got ${complete.status}`);
  let questAch = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    questAch = await call('GET', '/achievements', A.token);
    if (questAch.data?.achievements?.find((a) => a.slug === 'quest_1')?.earned) break;
    await new Promise((r) => setTimeout(r, 700));
  }
  check('quest_1 unlocked after completing a quest', questAch?.data?.achievements?.find((a) => a.slug === 'quest_1')?.earned === true, '');
  // Wallet delta is the quest reward PLUS the quest_1 achievement reward
  // (completion triggers the achievement check since v2.3.125).
  const questAchReward = Number(questAch?.data?.achievements?.find((a) => a.slug === 'quest_1')?.token_reward ?? 0);
  const balAfterQ = Number((await call('GET', '/wallet', A.token)).data?.balance ?? NaN);
  check('wallet credited quest + achievement rewards exactly', balAfterQ === balBeforeQ + reward + questAchReward, `before=${balBeforeQ} after=${balAfterQ} reward=${reward} ach=${questAchReward}`);
}

// ── Economy: referral credit is exact ───────────────────────────────────────
const sumA = await call('GET', '/referrals/summary', A.token);
const code = sumA.data?.referral_code || sumA.data?.summary?.referral_code;
const balBefore = Number((await call('GET', '/wallet', A.token)).data?.balance ?? NaN);
check('referral code issued', !!code, JSON.stringify(sumA.data).slice(0, 90));
if (code) {
  const apply = await call('POST', '/referrals/apply', B.token, { code });
  check('referral apply accepted', apply.status === 200 || apply.status === 201, `got ${apply.status}`);
  const balAfter = Number((await call('GET', '/wallet', A.token)).data?.balance ?? NaN);
  check('referrer credited exactly +50', balAfter === balBefore + 50, `before=${balBefore} after=${balAfter}`);
}

// ── Matching answers -> answers_10 achievement ──────────────────────────────
// Answering questions only unlocked its achievements via later unrelated
// actions until the /answer handler was wired (v2.3.126).
const questionsRes = await call('GET', '/matching/questions', A.token);
const questionList = questionsRes.data?.questions || questionsRes.data || [];
const answerable = (Array.isArray(questionList) ? questionList : []).filter((q) => (q.matching_options || q.options || []).length > 0).slice(0, 10);
check('matching questions answerable (10)', answerable.length >= 10, `got ${answerable.length}`);
let answered = 0;
for (const q of answerable) {
  const opt = (q.matching_options || q.options)[0];
  const r = await call('POST', '/matching/answer', A.token, { question_id: q.id, chosen_option_id: opt.id, importance: 1 });
  if (r.status === 200) answered++;
}
check('10 answers recorded', answered >= 10, `answered=${answered}`);
let ansAch = null;
for (let attempt = 0; attempt < 6; attempt++) {
  ansAch = await call('GET', '/achievements', A.token);
  if (ansAch.data?.achievements?.find((a) => a.slug === 'answers_10')?.earned) break;
  await new Promise((r) => setTimeout(r, 700));
}
check('answers_10 unlocked by answering', ansAch?.data?.achievements?.find((a) => a.slug === 'answers_10')?.earned === true, '');

// ── Daily check-in: claim, streak, achievement, idempotent re-claim ────────
// The check-in backend had no UI until the dashboard widget (v2.3.127);
// the battery pins the money math: 10 claim + 10 achievement reward.
const checkin0 = await call('GET', '/user/checkin', B.token);
check('checkin starts unclaimed', checkin0.data?.checked_in === false, JSON.stringify(checkin0.data));
const balBeforeC = Number((await call('GET', '/wallet', B.token)).data?.balance ?? NaN);
const claim = await call('POST', '/user/checkin', B.token, {});
check('checkin claim pays 10 at streak 1', claim.data?.checked_in === true && claim.data?.streak === 1 && Number(claim.data?.tokens_earned) === 10, JSON.stringify(claim.data));
let checkinAch = null;
for (let attempt = 0; attempt < 6; attempt++) {
  checkinAch = await call('GET', '/achievements', B.token);
  if (checkinAch.data?.achievements?.find((a) => a.slug === 'daily_checkin')?.earned) break;
  await new Promise((r) => setTimeout(r, 700));
}
check('daily_checkin unlocked by claiming', checkinAch?.data?.achievements?.find((a) => a.slug === 'daily_checkin')?.earned === true, '');
const balAfterC = Number((await call('GET', '/wallet', B.token)).data?.balance ?? NaN);
check('wallet credited claim + achievement (20)', balAfterC === balBeforeC + 20, `before=${balBeforeC} after=${balAfterC}`);
const reclaim = await call('POST', '/user/checkin', B.token, {});
check('re-claim same day is a no-op', reclaim.data?.checked_in === true && Number(reclaim.data?.tokens_earned) === 0, JSON.stringify(reclaim.data));

// ── Photo upload -> first_photo achievement ─────────────────────────────────
// Photo uploads only unlocked via later unrelated actions until POST
// /photos was wired (v2.3.126). Multipart: field name is 'photo'.
const tinyJpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwEf/9k=', 'base64');
const form = new FormData();
form.append('photo', new Blob([tinyJpeg], { type: 'image/jpeg' }), 'battery.jpg');
const photoRes = await fetch(`${API}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}` }, body: form });
const photoBody = await photoRes.json().catch(() => null);
check('photo upload (state: id)', photoRes.status === 200 && !!photoBody?.data?.id, `got ${photoRes.status}`);
let photoAch = null;
for (let attempt = 0; attempt < 6; attempt++) {
  photoAch = await call('GET', '/achievements', A.token);
  if (photoAch.data?.achievements?.find((a) => a.slug === 'first_photo')?.earned) break;
  await new Promise((r) => setTimeout(r, 700));
}
check('first_photo unlocked by uploading', photoAch?.data?.achievements?.find((a) => a.slug === 'first_photo')?.earned === true, '');

// ── Trust score (orphan backend until the /reputation widget) ───────────────
const trust = await call('GET', '/trust-score', A.token);
const t = trust.data || {};
check('trust score computed in range', trust.status === 200 && Number(t.score) >= 50 && Number(t.score) <= 100 && t.max_score === 100, JSON.stringify(t));
check('trust level + factors present', ['bronze', 'silver', 'gold'].includes(t.level) && typeof t.factors?.photo_count === 'number' && t.factors.photo_count >= 1, JSON.stringify(t.factors));

// ── Lifecycles: audio room, safety walk ─────────────────────────────────────
const room = await call('POST', '/audio-rooms', A.token, { name: `Battery Room ${stamp}` });
const roomId = room.data?.id || room.data?.room?.id || room.data?.data?.id;
check('audio room create (state: id)', [200, 201].includes(room.status) && !!roomId, `got ${room.status}`);
if (roomId) {
  check('audio room join', [200, 201].includes((await call('POST', `/audio-rooms/${roomId}/join`, B.token)).status), '');
  check('audio room leave', (await call('POST', `/audio-rooms/${roomId}/leave`, B.token)).status === 200, '');
}
const walk = await call('POST', '/safety/walk/start', A.token, { destination: 'Battery Park', start_lat: 42.33, start_lng: -83.04 });
const walkId = walk.data?.walk?.id;
check('safety walk start (state: walk id)', walk.status === 200 && !!walkId, `got ${walk.status}`);
if (walkId) {
  const active = await call('GET', '/safety/walk/active', A.token);
  check('active walk reflects start', active.data?.walk?.id === walkId, JSON.stringify(active.data).slice(0, 90));
  check('walk end', (await call('POST', `/safety/walk/${walkId}/end`, A.token, {})).status === 200, '');
  const after = await call('GET', '/safety/walk/active', A.token);
  check('no active walk after end', after.data?.walk === null, JSON.stringify(after.data).slice(0, 80));
}

// ── Guards: bogus ids must 4xx, never 500 ───────────────────────────────────
for (const [name, method, path, body] of [
  ['quest accept bogus', 'POST', '/quests/999999/accept', {}],
  ['chatroom invalid type', 'POST', '/chatrooms', { name: 'x', type: 'standard' }],
  ['video status bogus', 'PUT', '/video/999999/status', { status: 'ended' }],
  ['audio signal bogus room', 'POST', '/audio-rooms/999999/signal', { type: 'offer', target_user_id: B.id, sdp: 'x' }],
]) {
  const r = await call(method, path, A.token, body);
  check(`${name} -> 4xx`, r.status >= 400 && r.status < 500, `got ${r.status}`);
}

// ── Security boundaries ─────────────────────────────────────────────────────
for (const p of ['/auth/me', '/wallet', '/friends', '/notifications']) {
  const r = await call('GET', p, null);
  check(`unauth ${p} 401`, r.status === 401, `got ${r.status}`);
}
const probe = await fetch(`${BASE}/.env`);
check('scanner /.env 404', probe.status === 404, `got ${probe.status}`);

console.log(`RESULT pass=${pass} fail=${fail}${failures.length ? ` failures: ${failures.join('; ')}` : ''} A=${A.id} B=${B.id}`);
process.exit(fail ? 1 : 0);
