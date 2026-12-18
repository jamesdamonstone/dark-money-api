// Dark Money — join + member registry API (Netlify Function + Netlify Blobs)
// Store: Blobs store "members". Routes (via /api/* redirect):
//   POST /api/join          {name, email, style, payout, terms, ref?, password?} -> {ok, member_id, app_url}
//                           (an already-registered email gets 409 {error:"email_taken"} — never the existing ID;
//                           joins are throttled per IP; new members start email_verified:false with a verify_token)
//   POST /api/login         {email, member_id} or {email, password} -> {ok, member} (email + ID must match, or the member's password;
//                           ID login is refused with "password_required" once the member has a password; failed logins are throttled)
//   POST /api/set-password  {member_id, email, password, current_password?} -> {ok} (sets/replaces the login password;
 //                           requires the account's email, plus the current password once one is set — the member ID
 //                           was printed as the sid on member links until Dec 11, 2026 (links now carry the public
 //                           tracking code instead), so it is not enough proof on its own)
//   GET  /api/member?id=dm_xxx                                  -> {ok, member} (public fields only)
//   GET  /api/member?email=a@b.c                                -> {ok, existing} (existence ONLY — no name, no ID; audit P0-1)
//   GET  /api/verify?token=<verify_token>                       -> HTML page (marks the member's email verified; token is single-use)
//   GET  /api/admin/members  header x-admin-key: $ADMIN_KEY     -> {ok, count, members, totals} (unverified members carry verify_token + verify_url)
//   POST /api/admin/payout-code {member_id}  header x-admin-key -> {ok, code, expires} (6-digit payout identity code, 48h; audit P0-3)
//   POST /api/admin/payout-code-clear {member_id} header x-admin-key -> {ok} (clears the payout code after a payout completes)
//   POST /api/payout-request {member_id, email}                 -> {ok, requested_at} (queues a payout request; no money moves;
 //                           the email must match the account — the member ID alone is not enough proof)
//   GET  /api/admin/payout-requests  header x-admin-key         -> {ok, count, requests}
//   POST /api/admin/payout-sent {member_id}  header x-admin-key -> {ok} (marks a request sent, clearing the queue entry)
//   POST /api/checkin       {member_id, date}                   -> {ok, streak, bonus_pct, share_pct} (daily loyalty check-in; date = member's local YYYY-MM-DD; legacy manual route — check-in is automatic on GET /loyalty since Dec 9, 2026)
//   GET  /api/loyalty?id=dm_xxx[&date=YYYY-MM-DD]               -> {ok, streak, bonus_pct, share_pct, lapsed} (a read carrying a valid date auto-records that day's check-in first — Dec 9, 2026; since Dec 11, 2026 the check-in is recorded only for the session's own member — without a matching session the read is read-only)
//   GET  /api/purchases?id=dm_xxx                               -> {ok, purchases, totals} (member's tracked purchases + balance totals)
//   POST /api/admin/purchases {member_id, purchases[]} header x-admin-key -> {ok, count} (replaces the member's purchase snapshot; fed by ledger reconciliation)
//   GET  /api/offerwall/adgem/postback?<macros>&verifier=<hmac>  -> 200 "OK" (AdGem v2 server postback; HMAC-verified, deduped on transaction_id, credits the member's purchases as pending — Play & Earn, Dec 9, 2026)
//   POST /api/admin/offerwall-config {network, postback_key} header x-admin-key -> {ok} (seeds a wall's postback key into the offerwall store; keys never live in source)
//   POST /api/admin/network-config {network: "awin"|"cj", token} header x-admin-key -> {ok, network} (seeds a network API token into the "networkfeed" Blobs store; token values are never returned by any route or logged)
//   GET  /api/admin/network-config  header x-admin-key         -> {ok, networks:[{network, configured, set_at}]} (which networks have a token set — never values)
//   POST /api/admin/commission-sync header x-admin-key         -> {ok, run} (runs the Awin/CJ commission-feed sync once and returns the run summary)
//   GET  /api/admin/commission-sync-runs header x-admin-key    -> {ok, count, runs} (latest commission-sync run records from the networkfeed store, newest first)
//   GET  /api/admin/offerwall-events header x-admin-key          -> {ok, count, events} (recorded wall postback events, newest first)
//   GET  /api/offerwall/torox/postback?<params>&sig=<md5>       -> 200 "1" / "0" (Torox server postback; MD5-verified, IP-allowlisted, deduped on conversion id, credits the member's purchases as pending — Play & Earn, Dec 13, 2026)
//   POST /api/offerwall/torox/session (member session)          -> {ok, wall_url} (server-side Torox wall session; the placement token never reaches the client)
//   POST /api/admin/offerwall-block {member_id, blocked} header x-admin-key -> {ok, offerwall_blocked} (household lockout: the member never earns from the wall; set on Whitney's account Dec 9, 2026 at James's direction)
//   GET  /api/local/businesses                                  -> {ok, businesses} (active local businesses, public fields)
//   POST /api/local/claim  {member_id, business_id, amount, receipt} -> {ok, claim} (receipt = data URL photo; fingerprint blocks double-claims)
//   GET  /api/local/claims?id=dm_xxx                            -> {ok, claims, totals} (the member's local claims)
//   GET  /api/admin/local-businesses  header x-admin-key        -> {ok, businesses} (all, incl. inactive)
//   POST /api/admin/local-businesses {businesses[]} header x-admin-key -> {ok, count} (replaces the local registry)
//   GET  /api/admin/local-claims  header x-admin-key            -> {ok, count, claims} (all local claims, newest first)
//   GET  /api/admin/local-receipt?id=lc_xxx  header x-admin-key -> {ok, receipt} (the claim's receipt photo data URL)
//   POST /api/admin/local-claim-decide {claim_id, decision} header x-admin-key -> {ok, claim} (approve credits the member's purchases as confirmed)
//   GET  /api/health                                            -> {ok:true}
//   GET  /api/founding                                          -> {ok, total, taken, left} (founding slots: first 25 accounts to earn a confirmed commission, 1 per account, test accounts excluded)
//   POST /api/admin/test-flag {member_id, is_test} header x-admin-key -> {ok, is_test} (flags a house test account; test accounts never consume founding slots)
//   --- Redesign (Nov 25, 2026): sessions + account self-service. Member routes
//   below the line take the session token as Authorization: Bearer; the member
//   ID alone is no longer a credential anywhere it can be avoided.
//   GET  /api/session       (session)                             -> {ok, member (incl. own email), session_expires_at}
//   POST /api/logout        (session)                             -> {ok} (burns the token)
//   POST /api/change-password {current_password?, password} (session) -> {ok} (other sessions burned)
//   POST /api/change-email  {new_email, current_password?} (session)  -> {ok, email} (new address starts unverified)
//   POST /api/forgot-password {email}                             -> {ok} always (link mailed via /admin/mail-jobs)
//   POST /api/resend-verification (session)                       -> {ok} (fresh confirmation link mailed via /admin/mail-jobs)
//   POST /api/reset-password {token, password}                    -> {ok} (1-hour single-use token; burns all sessions)
//   GET  /api/reset?token=                                        -> HTML reset form
//   GET  /api/admin/mail-jobs / POST /api/admin/mail-jobs-sent    -> pending outgoing mail for the owner's mail watch
//   POST /api/click         {store, kind} (session)               -> {ok} (store-tap logging from the app; fire-and-forget)
//   GET  /api/clicks        (session)                             -> {ok, clicks:[{store, kind, ts}]} (the member's own recent store taps, last 14 days)
//   GET  /api/admin/activity?days=N  header x-admin-key           -> {ok, days, streaks, referrals, unverified, balances, member_labels} (per-day joins/check-ins/logins/actives/clicks, live + top streaks, top referrers, unverified members, money owed; days are America/Chicago)
//   GET  /api/admin/export  header x-admin-key                    -> full raw dump of members + local stores (backup format 2)
//   POST /api/admin/import  {stores} header x-admin-key           -> write an export back (restore; passwords survive)
// Local (brick-and-mortar, James Nov 24, 2026): businesses pay a % on in-person
// member purchases, verified by the shop's register QR + a receipt photo.
// Same 70/30 split as online. Claims live in the "local" Blobs store; approval
// appends a confirmed purchase to the member's purchases snapshot.
// Loyalty (James's schedule, Nov 22, 2026): daily check-ins build a streak. Day 2 earns +0.1%
// commission share; each further full week of streak adds +0.1%, capped at +5% (share max 75%).
// Missing a day resets the streak and the bonus to zero.
// Referral bonus (James, Nov 24, 2026): every 20 referred members who have completed a
// confirmed purchase adds a permanent +0.1% share, capped at +5%. It never resets, and
// signups without a confirmed purchase do not count. Stacks with the streak bonus.
// Referrals (Nov 23, 2026): join accepts an optional `ref` — originally the referring
// member's ID. It is validated against the registry and stored on the new record as
// `referred_by`. (Nov 24, 2026): every member now also has a public referral code
// (`ref_code`, "dmr_" + 8 chars) so invite links never expose the member ID, which
// doubles as a login credential. Join accepts a ref_code OR a legacy member ID and
// records `referred_by` as the referrer's member ID either way.
// Tracking codes (Dec 11, 2026): every member also has a public tracking code
// (`track_code`, "dmt_" + 10 chars). Tracked affiliate links carry the tracking
// code as their SID — never the member ID. SIDs resolve through resolveSid,
// which still accepts a legacy member ID so links minted before this change
// keep crediting. Same lazy-mint + index pattern as ref codes.
// Login, member and admin payloads report referral_count plus the referred members'
// first names. Plumbing only — no referral bonus or payout change rides on it yet.
// Member IDs: "dm_" + 10 chars (same format as the local link service).
// Balances are NOT stored here in v1 — the local ledger stays the money source of truth.
import { getStore } from "@netlify/blobs";
import { nfMoney, normalizeAwinTx, normalizeCjRecord, mergePurchaseRows } from "./networkfeed.mjs";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const APP_BASE = "https://darkmoney.strangefawkes.com/app.html";
const ALLOWED_ORIGINS = ["https://darkmoney.strangefawkes.com", "https://strangefawkes.com", "https://jamesdamonstone.github.io", "http://localhost:8000", "http://127.0.0.1:8000"];

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key, Authorization, X-Member-Token",
    "Vary": "Origin",
  };
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(origin) },
  });
}

function newMemberId() {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let id = "dm_";
  for (const b of bytes) id += ALPHABET[b % ALPHABET.length];
  return id;
}

// Referral codes: "dmr_" + 8 chars from the same unambiguous alphabet. Public —
// safe to print in invite links, unlike the member ID.
function newRefCode() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let code = "dmr_";
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return code;
}

// Make sure a member record carries a ref_code, generating and indexing one if
// not (records created before ref codes existed get theirs lazily, the first
// time a payload needs it). The "refcode:" index maps code -> member_id so
// join-time resolution never has to scan. Returns the code, or null if a
// unique one could not be minted (payloads then just omit it).
async function ensureRefCode(store, m) {
  if (m && typeof m.ref_code === "string" && /^dmr_[A-Za-z0-9]{8}$/.test(m.ref_code)) return m.ref_code;
  if (!m || !m.member_id) return null;
  for (let i = 0; i < 5; i++) {
    const candidate = newRefCode();
    if (await store.get("refcode:" + candidate)) continue;
    m.ref_code = candidate;
    await store.set("id:" + m.member_id, JSON.stringify(m));
    await store.set("refcode:" + candidate, m.member_id);
    return candidate;
  }
  return null;
}

// Resolve a join `ref` to the referrer's member ID. Accepts a ref_code
// (dmr_…) or a legacy member ID (dm_…) from older invite links; anything
// else — or a code that names nobody — resolves to null and is dropped.
async function resolveRef(store, ref) {
  if (/^dm_[A-Za-z0-9]{10}$/.test(ref)) {
    return (await store.get("id:" + ref)) ? ref : null;
  }
  if (/^dmr_[A-Za-z0-9]{8}$/.test(ref)) {
    const byIndex = await store.get("refcode:" + ref);
    if (byIndex) return byIndex;
    // Fall back to a scan in case an index entry is missing.
    const listing = await store.list({ prefix: "id:" });
    for (const blob of listing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try {
        const m = JSON.parse(raw);
        if (m.ref_code === ref) return m.member_id;
      } catch { /* skip corrupt record */ }
    }
  }
  return null;
}

// Tracking codes: "dmt_" + 10 chars from the same unambiguous alphabet
// (Dec 11, 2026 — Copilot review on the awesome-copilot skill PR). Public —
// this is the SID printed in every tracked affiliate link, so it is safe to
// share, unlike the member ID, which doubles as a login credential and must
// never appear in a link again.
function newTrackCode() {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let code = "dmt_";
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return code;
}

// Make sure a member record carries a track_code, generating and indexing
// one if not (records created before tracking codes existed get theirs
// lazily, the first time a payload needs it). The "trackcode:" index maps
// code -> member_id so SID resolution never has to scan. Returns the code,
// or null if a unique one could not be minted (payloads then just omit it).
async function ensureTrackCode(store, m) {
  if (m && typeof m.track_code === "string" && /^dmt_[A-Za-z0-9]{10}$/.test(m.track_code)) return m.track_code;
  if (!m || !m.member_id) return null;
  for (let i = 0; i < 5; i++) {
    const candidate = newTrackCode();
    if (await store.get("trackcode:" + candidate)) continue;
    m.track_code = candidate;
    await store.set("id:" + m.member_id, JSON.stringify(m));
    await store.set("trackcode:" + candidate, m.member_id);
    return candidate;
  }
  return null;
}

// Resolve a tracked link's SID to the member it credits. Accepts a tracking
// code (dmt_…) via the trackcode index (with the same scan fallback as
// resolveRef), or a legacy member ID (dm_…) — links minted before tracking
// codes existed carry the ID itself and must keep crediting. Anything else
// resolves to null.
async function resolveSid(store, sid) {
  if (/^dm_[A-Za-z0-9]{10}$/.test(sid)) {
    return (await store.get("id:" + sid)) ? sid : null;
  }
  if (/^dmt_[A-Za-z0-9]{10}$/.test(sid)) {
    const byIndex = await store.get("trackcode:" + sid);
    if (byIndex) return byIndex;
    // Fall back to a scan in case an index entry is missing.
    const listing = await store.list({ prefix: "id:" });
    for (const blob of listing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try {
        const m = JSON.parse(raw);
        if (m.track_code === sid) return m.member_id;
      } catch { /* skip corrupt record */ }
    }
  }
  return null;
}

function validEmail(e) {
  return typeof e === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 254;
}

function publicMember(m) {
  return { member_id: m.member_id, name: m.name, joined_at: m.joined_at, style: m.style, has_password: !!m.pw, ref_code: m.ref_code || null, track_code: m.track_code || null, email_verified: !!m.email_verified, offerwall_blocked: !!m.offerwall_blocked };
}

// Email verification tokens: 24 chars from the same unambiguous alphabet,
// indexed under "vtoken:" -> member_id (same pattern as the refcode index).
// Joining stays instant — the token only marks the address as confirmed
// when its link is clicked; the API sends no mail itself, so the verify
// URL reaches the member through the owner (admin payload carries it).
function newVerifyToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let token = "";
  for (const b of bytes) token += ALPHABET[b % ALPHABET.length];
  return token;
}

// Return the member's verify token, minting + indexing + persisting one if
// needed. Verified members (and token-less lookups that fail) return null.
async function ensureVerifyToken(store, m) {
  if (!m || !m.member_id || m.email_verified) return null;
  if (typeof m.verify_token === "string" && m.verify_token.length >= 24) return m.verify_token;
  for (let i = 0; i < 5; i++) {
    const candidate = newVerifyToken();
    if (await store.get("vtoken:" + candidate)) continue;
    m.verify_token = candidate;
    await store.set("id:" + m.member_id, JSON.stringify(m));
    await store.set("vtoken:" + candidate, m.member_id);
    return candidate;
  }
  return null;
}

// Referral view for one member: everyone whose record points back at them.
// First names only — that is all the member-facing payloads ever show.
async function referralInfo(store, memberId) {
  const listing = await store.list({ prefix: "id:" });
  const referrals = [];
  for (const blob of listing.blobs) {
    const raw = await store.get(blob.key);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      if (m.referred_by === memberId) {
        referrals.push({ name: (m.name || "").trim().split(/\s+/)[0] || "", joined_at: m.joined_at || null });
      }
    } catch { /* skip corrupt record */ }
  }
  referrals.sort((a, b) => (a.joined_at || "").localeCompare(b.joined_at || ""));
  return { referral_count: referrals.length, referrals };
}

// Passwords: PBKDF2-SHA256 via WebCrypto. Only the derived hash + salt are stored
// (on the member record as m.pw); the hash never leaves the server.
const PW_ITERATIONS = 100000;

function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function hashPassword(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}

async function makePasswordRecord(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await hashPassword(password, salt, PW_ITERATIONS);
  return { algo: "pbkdf2-sha256", iter: PW_ITERATIONS, salt: b64(salt), hash: b64(hash), set_at: new Date().toISOString() };
}

async function checkPassword(password, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  const hash = await hashPassword(password, unb64(rec.salt), rec.iter || PW_ITERATIONS);
  const expected = unb64(rec.hash);
  if (hash.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash[i] ^ expected[i];
  return diff === 0;
}

function validPassword(p) {
  return typeof p === "string" && p.length >= 8 && p.length <= 200;
}

// Sessions (redesign, Nov 25, 2026): a successful login (or join) mints a
// random session token, and the member routes take it as
// "Authorization: Bearer <token>" instead of trusting the member ID —
// the ID is printed as the sid on every link a member generates, so it
// can no longer be the credential. Tokens live in their own Blobs store
// so a registry restore never resurrects sessions. "Keep me logged in"
// (remember, the default) = 90 days, sliding: a validation with less
// than half the window left extends it back to a full 90 days, so an
// active member — or their agent — effectively never has to log in
// again. Without it: 24 hours, and the app keeps the token in
// sessionStorage only. Logout and password resets burn tokens.
const SESSION_REMEMBER_MS = 90 * 24 * 3600 * 1000;
const SESSION_SHORT_MS = 24 * 3600 * 1000;

function newSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let t = "";
  for (const b of bytes) t += ALPHABET[b % ALPHABET.length];
  return t;
}

async function mintSession(sessStore, memberId, remember) {
  for (let i = 0; i < 5; i++) {
    const token = newSessionToken();
    if (await sessStore.get("sess:" + token)) continue;
    const now = Date.now();
    const rec = { member_id: memberId, created_at: now, expires_at: now + (remember ? SESSION_REMEMBER_MS : SESSION_SHORT_MS), remember: !!remember };
    await sessStore.set("sess:" + token, JSON.stringify(rec));
    return { token, expires_at: rec.expires_at };
  }
  return null;
}

function sessionTokenFrom(req) {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return (req.headers.get("x-member-token") || "").trim();
}

// Resolve the caller's session to { token, member, expires_at, remember },
// or null. Burns expired tokens; slides remembered sessions forward.
async function requireSession(req, sessStore, store) {
  const token = sessionTokenFrom(req);
  if (!token) return null;
  const raw = await sessStore.get("sess:" + token);
  if (!raw) return null;
  let rec;
  try { rec = JSON.parse(raw); } catch { return null; }
  const now = Date.now();
  if (!rec.member_id || !rec.expires_at || rec.expires_at <= now) {
    await sessStore.delete("sess:" + token);
    return null;
  }
  if (rec.remember && rec.expires_at - now < SESSION_REMEMBER_MS / 2) {
    rec.expires_at = now + SESSION_REMEMBER_MS;
    await sessStore.set("sess:" + token, JSON.stringify(rec));
  }
  const mRaw = await store.get("id:" + rec.member_id);
  if (!mRaw) return null;
  return { token, member: JSON.parse(mRaw), expires_at: rec.expires_at, remember: !!rec.remember };
}

async function burnMemberSessions(sessStore, memberId, exceptToken) {
  const listing = await sessStore.list({ prefix: "sess:" });
  for (const blob of listing.blobs) {
    if (exceptToken && blob.key === "sess:" + exceptToken) continue;
    const raw = await sessStore.get(blob.key);
    if (!raw) continue;
    try { if (JSON.parse(raw).member_id === memberId) await sessStore.delete(blob.key); } catch { /* skip corrupt record */ }
  }
}

const RESET_WINDOW_MS = 3600 * 1000;


// Login throttling: failed-attempt timestamps live in the "security" Blobs
// store, keyed per email and per client IP. After 5 failures for one email
// (or 20 from one IP) inside a rolling 15-minute window, /login answers 429
// until the window passes. A successful login clears the email's counter.
// Every helper swallows store errors — throttling must never break login.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_EMAIL_LIMIT = 5;
const LOGIN_IP_LIMIT = 20;

function clientIp(req) {
  const nf = req.headers.get("x-nf-client-connection-ip");
  if (nf && nf.trim()) return nf.trim().slice(0, 64);
  const xff = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  return xff ? xff.slice(0, 64) : "unknown";
}

async function loadFailList(secStore, key) {
  try {
    const raw = await secStore.get(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - LOGIN_WINDOW_MS;
    return parsed.filter((t) => typeof t === "number" && t > cutoff);
  } catch { return []; }
}

async function loginThrottled(secStore, email, ip) {
  try {
    const byEmail = await loadFailList(secStore, "loginfail:email:" + email);
    if (byEmail.length >= LOGIN_EMAIL_LIMIT) return true;
    const byIp = await loadFailList(secStore, "loginfail:ip:" + ip);
    return byIp.length >= LOGIN_IP_LIMIT;
  } catch { return false; }
}

async function recordLoginFailure(secStore, email, ip) {
  try {
    const now = Date.now();
    for (const key of ["loginfail:email:" + email, "loginfail:ip:" + ip]) {
      const list = await loadFailList(secStore, key);
      list.push(now);
      await secStore.set(key, JSON.stringify(list));
    }
  } catch { /* never break login */ }
}

async function clearLoginFailures(secStore, email) {
  try { await secStore.delete("loginfail:email:" + email); } catch { /* never break login */ }
}

// Generic timestamp-list counters in the "security" store — the same
// pattern as the login throttle, with a caller-chosen window. Used for the
// per-IP join throttle and the failed-admin-key guard. Every helper
// swallows store errors: a counter failure must never break a request.
const JOIN_WINDOW_MS = 60 * 60 * 1000;
const JOIN_IP_LIMIT = 10;
const ADMIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_IP_LIMIT = 20;

async function loadTsList(secStore, key, windowMs) {
  try {
    const raw = await secStore.get(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - windowMs;
    return parsed.filter((t) => typeof t === "number" && t > cutoff);
  } catch { return []; }
}

async function bumpTsList(secStore, key, windowMs) {
  try {
    const list = await loadTsList(secStore, key, windowMs);
    list.push(Date.now());
    await secStore.set(key, JSON.stringify(list));
  } catch { /* never break the request */ }
}

// Security event log: a capped rolling list in the "security" store,
// appended wherever a throttle or guard fires — failed logins, login/join
// throttle trips, failed admin keys, admin-guard trips. Read back through
// GET /admin/security-events so the owner's heartbeat watch can spot
// attack patterns (the throttles alone are silent). Every helper swallows
// store errors: logging must never break a request.
const SEC_EVENT_KEY = "events";
const SEC_EVENT_CAP = 500;

async function logSecurityEvent(secStore, type, detail) {
  try {
    const raw = await secStore.get(SEC_EVENT_KEY);
    let list = [];
    if (raw) {
      try { const p = JSON.parse(raw); if (Array.isArray(p)) list = p; } catch { /* start fresh */ }
    }
    list.push({ ts: Date.now(), type, ...(detail || {}) });
    if (list.length > SEC_EVENT_CAP) list = list.slice(list.length - SEC_EVENT_CAP);
    await secStore.set(SEC_EVENT_KEY, JSON.stringify(list));
  } catch { /* never break the request */ }
}

async function loadSecurityEvents(secStore, sinceMs) {
  try {
    const raw = await secStore.get(SEC_EVENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sinceMs ? parsed.filter((e) => e && typeof e.ts === "number" && e.ts >= sinceMs) : parsed;
  } catch { return []; }
}

// Activity log (Dec 1, 2026): per-day member activity in its own Blobs
// store "activity", one JSON doc per Chicago day at key "day:YYYY-MM-DD":
// { logins: [{m, ts}], actives: [member_id...], clicks: [{m, s, k, ts}] }.
// Logins are explicit /login and /join successes; actives are members
// whose session validated that day (the app opened while signed in),
// deduped per day; clicks are store taps the app reports (kind "open" =
// card tap through to the store, "copy" = copy-link tap). Read back
// through GET /admin/activity. Every helper swallows store errors —
// activity logging must never break a request.
const ACT_DAY_CAP = 5000;

function chicagoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
}

async function loadActDay(actStore, day) {
  try {
    const raw = await actStore.get("day:" + day);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === "object") return { logins: Array.isArray(p.logins) ? p.logins : [], actives: Array.isArray(p.actives) ? p.actives : [], clicks: Array.isArray(p.clicks) ? p.clicks : [] };
    }
  } catch { /* start fresh */ }
  return { logins: [], actives: [], clicks: [] };
}

async function recordActivity(actStore, kind, memberId, extra) {
  try {
    if (!memberId) return;
    const day = chicagoToday();
    const rec = await loadActDay(actStore, day);
    if (kind === "login") rec.logins.push({ m: memberId, ts: Date.now() });
    else if (kind === "active") { if (rec.actives.includes(memberId)) return; rec.actives.push(memberId); }
    else if (kind === "click") rec.clicks.push({ m: memberId, ts: Date.now(), ...(extra || {}) });
    else return;
    if (rec.logins.length > ACT_DAY_CAP) rec.logins = rec.logins.slice(rec.logins.length - ACT_DAY_CAP);
    if (rec.clicks.length > ACT_DAY_CAP) rec.clicks = rec.clicks.slice(rec.clicks.length - ACT_DAY_CAP);
    await actStore.set("day:" + day, JSON.stringify(rec));
  } catch { /* never break the request */ }
}

async function joinThrottled(secStore, ip) {
  try {
    const list = await loadTsList(secStore, "join:ip:" + ip, JOIN_WINDOW_MS);
    return list.length >= JOIN_IP_LIMIT;
  } catch { return false; }
}

async function adminThrottled(secStore, ip) {
  try {
    const list = await loadTsList(secStore, "adminfail:ip:" + ip, ADMIN_WINDOW_MS);
    return list.length > ADMIN_IP_LIMIT;
  } catch { return false; }
}

function validDay(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

function shiftDay(dateStr, delta) {
  const parts = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]) + delta * 86400000);
  return t.toISOString().slice(0, 10);
}

function loyaltyBonus(streak) {
  if (!streak || streak < 2) return 0;
  const b = 0.1 + 0.1 * Math.floor((streak - 2) / 7);
  return Math.round(Math.min(5, b) * 10) / 10;
}

function loyaltyDates(rec) {
  if (Array.isArray(rec.dates) && rec.dates.length) return rec.dates;
  // Legacy records predate per-day history: reconstruct the live streak's days.
  const out = [];
  if (rec.last_date && rec.streak > 0) {
    for (let i = rec.streak - 1; i >= 0; i--) out.push(shiftDay(rec.last_date, -i));
  }
  return out;
}

// Apply one day's check-in to a member's loyalty record (idempotent per day:
// a repeat for the same date changes nothing). Shared by POST /checkin (the
// legacy manual button) and the automatic check-in on GET /loyalty — James,
// Dec 9, 2026: check-in is automatic again. Opening the app with a live
// session IS the day's check-in; no tap required.
async function applyCheckin(store, memberId, date) {
  let rec = null;
  const recRaw = await store.get("loyalty:" + memberId);
  if (recRaw) { try { rec = JSON.parse(recRaw); } catch { rec = null; } }
  if (!rec) rec = { streak: 0, last_date: null, total_checkins: 0 };
  let already = false;
  if (rec.last_date === date) {
    // One check-in per day: a repeat the same day changes nothing.
    already = true;
  } else if (rec.last_date === shiftDay(date, -1)) {
    rec.streak = (rec.streak || 0) + 1;
    rec.last_date = date;
    rec.total_checkins = (rec.total_checkins || 0) + 1;
  } else {
    // First ever check-in, or a missed day — the streak (re)starts at 1.
    rec.streak = 1;
    rec.last_date = date;
    rec.total_checkins = (rec.total_checkins || 0) + 1;
  }
  if (!already) {
    if (!Array.isArray(rec.dates)) rec.dates = loyaltyDates(rec);
    if (!rec.dates.includes(date)) {
      rec.dates.push(date);
      rec.dates.sort();
      if (rec.dates.length > 90) rec.dates = rec.dates.slice(-90);
    }
  }
  await store.set("loyalty:" + memberId, JSON.stringify(rec));
  return { rec, already };
}

function referralBonus(qualifiedCount) {
  const tiers = Math.floor((qualifiedCount || 0) / 20);
  return Math.round(Math.min(5, tiers * 0.1) * 10) / 10;
}

// Count a member's referred members, and how many of them have completed a
// confirmed purchase (at least one purchase in confirmed or paid status).
// Tiered bonus system (Dec 13, 2026, James's design) — a SEPARATE program
// from standard referrals (the +0.1% share ladder in loyaltyView is never
// touched by it). For each referred member, the referrer earns a bonus in
// round tiers, and a tier unlocks only when Dark Money's share of that
// member's confirmed purchases (commission minus member_share) reaches the
// tier amount — bonuses are NEVER uncovered; there is no marketing budget
// behind them. Records live in their own ledger at "tierbonuses:{referrer}"
// so they never count as purchases and never enter referral qualification.
// Creator accounts are ordinary member accounts whose record carries
// tier_table: "creator" — the ONLY difference is the bigger ladder.
const TIER_TABLES = { member: [1, 2, 5, 10], creator: [5, 10, 25, 50, 100] };
function tierDueFor(table, house) {
  let due = 0;
  for (const t of table) if (house >= t) due = t;
  return due;
}
async function loadTierBonuses(store, memberId) {
  try {
    const raw = await store.get("tierbonuses:" + memberId);
    if (raw) { const p = JSON.parse(raw); if (Array.isArray(p)) return p; }
  } catch { /* start fresh */ }
  return [];
}
async function applyTierBonuses(store, referredMemberId) {
  try {
    const raw = await store.get("id:" + referredMemberId);
    if (!raw) return;
    let referred; try { referred = JSON.parse(raw); } catch { return; }
    const referrerId = referred && referred.referred_by;
    if (!referrerId || referrerId === referredMemberId) return;
    const refRaw = await store.get("id:" + referrerId);
    if (!refRaw) return;
    let referrer; try { referrer = JSON.parse(refRaw); } catch { return; }
    const table = TIER_TABLES[referrer.tier_table === "creator" ? "creator" : "member"];
    const pRaw = await store.get("purchases:" + referredMemberId);
    let purchases = [];
    if (pRaw) { try { const p = JSON.parse(pRaw); if (Array.isArray(p)) purchases = p; } catch { purchases = []; } }
    let house = 0;
    for (const p of purchases) {
      if (p && (p.status === "confirmed" || p.status === "paid")) house += Math.max(0, (p.commission || 0) - (p.member_share || 0));
    }
    house = Math.round(house * 100) / 100;
    const due = tierDueFor(table, house);
    const bonuses = await loadTierBonuses(store, referrerId);
    let already = 0;
    for (const b of bonuses) if (b && b.referred_member === referredMemberId) already += (b.amount || 0);
    already = Math.round(already * 100) / 100;
    if (due === already) return;
    bonuses.push({
      id: "tierbonus:" + referredMemberId + ":" + Date.now(),
      referred_member: referredMemberId,
      amount: Math.round((due - already) * 100) / 100,
      house_at_award: house,
      date: new Date().toISOString().slice(0, 10),
    });
    await store.set("tierbonuses:" + referrerId, JSON.stringify(bonuses));
  } catch { /* a bonus hiccup must never break a purchase flow */ }
}

async function qualifiedReferralCount(store, memberId) {
  const listing = await store.list({ prefix: "id:" });
  const referredIds = [];
  for (const blob of listing.blobs) {
    const raw = await store.get(blob.key);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      if (m.referred_by === memberId) referredIds.push(m.member_id);
    } catch { /* skip corrupt record */ }
  }
  let qualified = 0;
  for (const rid of referredIds) {
    const pRaw = await store.get("purchases:" + rid);
    if (!pRaw) continue;
    try {
      const purchases = JSON.parse(pRaw);
      if (Array.isArray(purchases) && purchases.some((p) => p.status === "confirmed" || p.status === "paid")) qualified++;
    } catch { /* skip corrupt record */ }
  }
  return { qualified, total: referredIds.length };
}

function loyaltyView(rec, todayStr, qualifiedReferrals, totalReferrals) {
  const refBonus = referralBonus(qualifiedReferrals);
  const refFields = {
    referral_bonus_pct: refBonus,
    referral_count: qualifiedReferrals || 0,
    referrals_total: totalReferrals || 0,
  };
  if (!rec) {
    const empty_days = [];
    if (todayStr) {
      for (let i = 13; i >= 0; i--) {
        const d = shiftDay(todayStr, -i);
        empty_days.push({ date: d, checked: false, today: d === todayStr });
      }
    }
    return { streak: 0, streak_bonus_pct: 0, bonus_pct: refBonus, share_pct: Math.round((70 + refBonus) * 10) / 10, last_date: null, total_checkins: 0, lapsed: false, checked_today: false, recent_days: empty_days, ...refFields };
  }
  let streak = rec.streak || 0;
  let lapsed = false;
  if (todayStr && rec.last_date && rec.last_date < shiftDay(todayStr, -1)) {
    streak = 0;
    lapsed = true;
  }
  const streakBonus = loyaltyBonus(streak);
  const bonus = Math.round((streakBonus + refBonus) * 10) / 10;
  let recent_days = [];
  if (todayStr) {
    const set = new Set(loyaltyDates(rec));
    for (let i = 13; i >= 0; i--) {
      const d = shiftDay(todayStr, -i);
      recent_days.push({ date: d, checked: set.has(d), today: d === todayStr });
    }
  }
  return {
    streak, streak_bonus_pct: streakBonus, bonus_pct: bonus, share_pct: Math.round((70 + bonus) * 10) / 10,
    last_date: rec.last_date || null, total_checkins: rec.total_checkins || 0, lapsed,
    checked_today: !!todayStr && rec.last_date === todayStr,
    recent_days, ...refFields,
  };
}

// ---------------- Affiliate network commission feed (Dec 16, 2026) ----------------
// Pulls real transactions from Awin + CJ on a schedule (and on demand via
// POST /admin/commission-sync) and credits members through the same
// money-in pattern as the offerwall postbacks: the network's own API is
// the verification (Bearer token, seeded via /admin/network-config into
// the "networkfeed" Blobs store — never in source, never logged), every
// run is audit-logged as a run record in that store, dedupe is on the
// NETWORK's transaction id (row id "awin_<transactionId>" /
// "cj_<commissionId>"), rows credit as pending at the member's current
// loyalty share and only reach confirmed on the network's own
// approved/closed-equivalent status. Rows MERGE into the member's
// purchases:<memberId> array (mergePurchaseRows) — the snapshot is
// never replaced, so offerwall/manual/local rows survive. Pure helpers
// (status mapping, normalization, merge) live in ./networkfeed.mjs.
const AWIN_PUBLISHER_ID = "3161005";
const CJ_PUBLISHER_CID = "8132017";
const FEED_WINDOW_DAYS = 90;

async function feedSharePct(membersStore, memberId) {
  let loyRec = null;
  const loyRaw = await membersStore.get("loyalty:" + memberId);
  if (loyRaw) { try { loyRec = JSON.parse(loyRaw); } catch { loyRec = null; } }
  const rq = await qualifiedReferralCount(membersStore, memberId);
  const todayStr = new Date().toISOString().slice(0, 10);
  return loyaltyView(loyRec, todayStr, rq.qualified, rq.total).share_pct;
}

// Founding offer (James, Dec 18, 2026): the first 25 ACCOUNTS to earn a
// confirmed commission get 100% of that commission — one slot per account,
// counted in the order commissions confirm (the published terms). A slot
// is used once an account has any purchase at confirmed/paid. Test
// accounts (is_test on the member record, set via POST /admin/test-flag)
// never consume a slot.
const FOUNDING_TOTAL = 25;

// Every non-test account holding at least one confirmed/paid purchase,
// with the date of its earliest confirmed purchase, sorted into founding
// order: earliest confirmed purchase first (transaction date; a row with
// no date sorts last), ties broken by member join order. The founding
// set is the first FOUNDING_TOTAL of these. Derived from live purchase
// data on every call — there is no separate founding registry to drift.
async function foundingCandidates(membersStore) {
  const cands = [];
  const listing = await membersStore.list({ prefix: "purchases:" });
  for (const blob of listing.blobs) {
    const memberId = blob.key.slice("purchases:".length);
    const rawP = await membersStore.get(blob.key);
    if (!rawP) continue;
    let purchases;
    try { purchases = JSON.parse(rawP); } catch { continue; }
    if (!Array.isArray(purchases)) continue;
    let earliest = null;
    for (const p of purchases) {
      if (p && (p.status === "confirmed" || p.status === "paid")) {
        const d = typeof p.date === "string" && p.date ? p.date : "9999-12-31";
        if (earliest === null || d < earliest) earliest = d;
      }
    }
    if (earliest === null) continue;
    const rawM = await membersStore.get("id:" + memberId);
    if (!rawM) continue;
    let m;
    try { m = JSON.parse(rawM); } catch { continue; }
    if (m.is_test) continue;
    cands.push({ member_id: memberId, earliest, joined_at: m.joined_at || "" });
  }
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  cands.sort((a, b) => cmpStr(a.earliest, b.earliest) || cmpStr(a.joined_at, b.joined_at) || cmpStr(a.member_id, b.member_id));
  return cands;
}

async function countFoundingTaken(membersStore) {
  return Math.min((await foundingCandidates(membersStore)).length, FOUNDING_TOTAL);
}

async function foundingSet(membersStore) {
  return new Set((await foundingCandidates(membersStore)).slice(0, FOUNDING_TOTAL).map((c) => c.member_id));
}

// Founding enforcement (Dec 18, 2026): runs after every purchase write
// for a member, BEFORE applyTierBonuses so tier bonuses are computed on
// post-founding house share (a founding row contributes $0 of house
// share — bonuses stay covered). If the member is in the founding set,
// their earliest confirmed/paid row is flagged `founding: true` and its
// member_share is raised to the full commission; the share the row
// carried before is kept on the row as `founding_prev_share`, so the
// adjustment is exactly reversible. If the member is not in the set
// (test accounts never are; a member whose founding row reversed drops
// out), any founding flag they hold is removed and the stored
// pre-founding share restored (capped at the row's commission). Because
// the set is re-derived from live data on every call, reversals and
// backdated rows self-correct on the member's next purchase write.
async function applyFounding(store, memberId) {
  try {
    const set = await foundingSet(store);
    const pRaw = await store.get("purchases:" + memberId);
    if (!pRaw) return;
    let purchases;
    try { purchases = JSON.parse(pRaw); } catch { return; }
    if (!Array.isArray(purchases)) return;
    const dateKey = (p) => (typeof p.date === "string" && p.date ? p.date : "9999-12-31");
    let target = null;
    if (set.has(memberId)) {
      for (const p of purchases) {
        if (!p || (p.status !== "confirmed" && p.status !== "paid")) continue;
        if (!target || dateKey(p) < dateKey(target)) target = p;
      }
    }
    let changed = false;
    for (const p of purchases) {
      if (!p) continue;
      if (p === target) {
        const commission = nfMoney(p.commission);
        if (!p.founding) {
          p.founding_prev_share = nfMoney(p.member_share);
          p.founding = true;
          changed = true;
        } else if (nfMoney(p.member_share) !== commission && typeof p.founding_prev_share === "number" && nfMoney(p.member_share) !== nfMoney(p.founding_prev_share)) {
          // The share moved under an existing flag (the commission sync
          // recomputes it when a row's commission changes): the current
          // share is the fresh non-founding share — remember it before
          // re-raising to the full commission.
          p.founding_prev_share = nfMoney(p.member_share);
          changed = true;
        }
        if (nfMoney(p.member_share) !== commission) { p.member_share = commission; changed = true; }
      } else if (p.founding) {
        delete p.founding;
        if (typeof p.founding_prev_share === "number") {
          p.member_share = Math.min(nfMoney(p.founding_prev_share), nfMoney(p.commission));
          delete p.founding_prev_share;
        }
        changed = true;
      }
    }
    if (changed) await store.set("purchases:" + memberId, JSON.stringify(purchases));
  } catch { /* a founding hiccup must never break a purchase flow */ }
}

async function fetchAwinTransactions(token, warnings) {
  const byId = new Map();
  const now = Date.now();
  const fmt = (t) => new Date(t).toISOString().slice(0, 19);
  // (a) Legacy transactions list — where tracked sales live. Max
  // 31-day range per call, so the 90-day window goes in 30-day chunks.
  for (let back = FEED_WINDOW_DAYS; back > 0; back -= 30) {
    const start = fmt(now - back * 86400000);
    const end = fmt(now - (back - 30) * 86400000 > now ? now : now - (back - 30) * 86400000);
    const u = "https://api.awin.com/publishers/" + AWIN_PUBLISHER_ID + "/transactions/?startDate=" + encodeURIComponent(start) + "&endDate=" + encodeURIComponent(end) + "&timezone=UTC&dateType=transaction";
    const resp = await fetch(u, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    if (!resp.ok) throw new Error("awin_transactions_http_" + resp.status);
    const data = await resp.json().catch(() => null);
    if (!Array.isArray(data)) throw new Error("awin_transactions_bad_shape");
    for (const tx of data) { const n = normalizeAwinTx(tx); if (n) byId.set(n.id, n); }
  }
  // (b) New public API transaction-queries (the endpoint named in the
  // build brief) — these are publisher enquiries, not the transaction
  // list (see networkfeed.mjs header). Enquiries that have linked to a
  // real transaction normalize to that transaction's row id and dedupe
  // against (a); the rest are skipped by the normalizer. A failure here
  // must not lose (a)'s results, so it degrades to a warning.
  try {
    let pageToken = null;
    for (let page = 0; page < 20; page++) {
      const gte = new Date(now - FEED_WINDOW_DAYS * 86400000).toISOString();
      const lt = new Date(now).toISOString();
      let u = "https://api.awin.com/public/v1/publishers/" + AWIN_PUBLISHER_ID + "/transaction-queries?transactionDateGte=" + encodeURIComponent(gte) + "&transactionDateLt=" + encodeURIComponent(lt) + "&limit=100";
      if (pageToken) u += "&pageToken=" + encodeURIComponent(pageToken);
      const resp = await fetch(u, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
      if (!resp.ok) throw new Error("awin_queries_http_" + resp.status);
      const data = await resp.json().catch(() => null);
      const results = data && Array.isArray(data.results) ? data.results : [];
      for (const tx of results) { const n = normalizeAwinTx(tx); if (n) byId.set(n.id, n); }
      pageToken = data && typeof data.nextPageToken === "string" && data.nextPageToken ? data.nextPageToken : null;
      if (!pageToken) break;
    }
  } catch (e) {
    warnings.push("awin_transaction_queries: " + (e && e.message ? e.message : "error"));
  }
  return [...byId.values()];
}

async function fetchCjCommissions(token) {
  const out = [];
  const now = Date.now();
  // CJ caps one query at 31 days; page the 90-day window in 30-day
  // chunks by event date, and page inside each chunk on
  // sinceCommissionId until payloadComplete (max 10,000 per call).
  for (let back = FEED_WINDOW_DAYS; back > 0; back -= 30) {
    const since = new Date(now - back * 86400000).toISOString();
    const before = new Date(now - (back - 30) * 86400000 > now ? now : now - (back - 30) * 86400000).toISOString();
    let cursor = null;
    for (let page = 0; page < 50; page++) {
      const cursorArg = cursor ? ', sinceCommissionId: "' + cursor + '"' : "";
      const query = "{ publisherCommissions(forPublishers: [\"" + CJ_PUBLISHER_CID + "\"], sinceEventDate: \"" + since + "\", beforeEventDate: \"" + before + "\"" + cursorArg + ") { count maxCommissionId payloadComplete records { commissionId advertiserId advertiserName actionStatus validationStatus original eventDate postingDate saleAmountUsd pubCommissionAmountUsd shopperId sid } } }";
      const resp = await fetch("https://commissions.api.cj.com/query", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
        body: query,
      });
      if (!resp.ok) throw new Error("cj_http_" + resp.status);
      const data = await resp.json().catch(() => null);
      if (data && Array.isArray(data.errors) && data.errors.length) throw new Error("cj_graphql_error");
      const pc = data && data.data && data.data.publisherCommissions;
      if (!pc || !Array.isArray(pc.records)) throw new Error("cj_bad_shape");
      for (const rec of pc.records) { const n = normalizeCjRecord(rec); if (n) out.push(n); }
      if (pc.payloadComplete || !pc.maxCommissionId) break;
      cursor = String(pc.maxCommissionId);
    }
  }
  return out;
}

// Run one commission sync across both networks. Each network is
// isolated: an error in one is recorded in its run counts and never
// aborts the other. Returns (and audit-logs) the run summary. Shared
// by POST /admin/commission-sync and the daily scheduled function
// (netlify/functions/commission-sync.mjs), which calls it directly —
// tokens come from the networkfeed store, no admin key / HTTP needed.
export async function runCommissionSyncShared() {
  const membersStore = getStore({ name: "members", consistency: "strong" });
  const feedStore = getStore({ name: "networkfeed", consistency: "strong" });
  const startedAt = new Date().toISOString();
  const run = { started_at: startedAt, finished_at: null, networks: {} };
  for (const network of ["awin", "cj"]) {
    const counts = { configured: false, fetched: 0, credited_new: 0, updated: 0, skipped_unattributed: 0, errors: 0, warnings: [] };
    run.networks[network] = counts;
    try {
      let token = "";
      const cfgRaw = await feedStore.get("config:" + network);
      if (cfgRaw) { try { token = JSON.parse(cfgRaw).token || ""; } catch { token = ""; } }
      if (!token) { counts.warnings.push("no_token_configured"); continue; }
      counts.configured = true;
      const txs = network === "awin" ? await fetchAwinTransactions(token, counts.warnings) : await fetchCjCommissions(token);
      counts.fetched = txs.length;
      const byMember = new Map();
      for (const tx of txs) {
        const memberId = tx.sid ? await resolveSid(membersStore, tx.sid) : null;
        if (!memberId) { counts.skipped_unattributed++; continue; }
        if (!byMember.has(memberId)) byMember.set(memberId, []);
        byMember.get(memberId).push(tx);
      }
      for (const [memberId, rows] of byMember) {
        let purchases = [];
        const pRaw = await membersStore.get("purchases:" + memberId);
        if (pRaw) { try { const parsed = JSON.parse(pRaw); if (Array.isArray(parsed)) purchases = parsed; } catch { purchases = []; } }
        let sharePct = null;
        let changed = false;
        for (const tx of rows) {
          if (sharePct === null) sharePct = await feedSharePct(membersStore, memberId);
          const row = {
            id: tx.id,
            store: (tx.storeName || (network === "awin" ? "Awin" : "CJ") + " advertiser " + (tx.advertiserId || "")).trim().slice(0, 120),
            date: validDay(tx.date) ? tx.date : null,
            sale_amount: nfMoney(tx.sale),
            commission: nfMoney(tx.commission),
            // Member share = current loyalty share of the commission,
            // hard-capped at the commission (same rule as the
            // offerwall postback paths). An existing row whose
            // commission has not moved keeps its original share — a
            // later streak change must not rewrite credited amounts.
            member_share: 0,
            status: tx.status,
            source: network,
            advertiser_id: tx.advertiserId,
          };
          const existing = purchases.find((p) => p && p.id === row.id);
          row.member_share = existing && nfMoney(existing.commission) === row.commission
            ? nfMoney(existing.member_share)
            : Math.min(Math.round(row.commission * sharePct) / 100, row.commission);
          const merged = mergePurchaseRows(purchases, row);
          purchases = merged.rows;
          if (merged.action === "new") { counts.credited_new++; changed = true; }
          else if (merged.action === "updated") { counts.updated++; changed = true; }
        }
        if (changed) {
          await membersStore.set("purchases:" + memberId, JSON.stringify(purchases));
          await applyFounding(membersStore, memberId);
          await applyTierBonuses(membersStore, memberId);
        }
      }
    } catch (e) {
      counts.errors++;
      counts.warnings.push("sync_error: " + (e && e.message ? String(e.message).slice(0, 120) : "unknown"));
    }
  }
  run.finished_at = new Date().toISOString();
  try { await feedStore.set("run:" + startedAt, JSON.stringify(run)); } catch { /* audit write must not fail the sync */ }
  return run;
}

export default async (req) => {
  const url = new URL(req.url);
  const origin = req.headers.get("origin") || "";
  const path = url.pathname.replace(/^\/api/, "") || "/";

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (path === "/health") return json({ ok: true, service: "dark-money-join" }, 200, origin);

  if (path === "/founding" && req.method === "GET") {
    const fStore = getStore({ name: "members", consistency: "strong" });
    const taken = await countFoundingTaken(fStore);
    return json({ ok: true, total: FOUNDING_TOTAL, taken, left: FOUNDING_TOTAL - taken }, 200, origin);
  }

  const store = getStore({ name: "members", consistency: "strong" });
  const secStore = getStore({ name: "security", consistency: "strong" });
  const sessStore = getStore({ name: "sessions", consistency: "strong" });
  const actStore = getStore({ name: "activity", consistency: "strong" });

  // Admin gate, centralized: every /admin/* route needs the admin key.
  // Failed key attempts are counted per IP in the security store; past 20
  // failures inside 15 minutes the IP gets 429s on admin routes until the
  // window passes. The per-route key checks below stay as a backstop.
  if (path.startsWith("/admin/")) {
    const gateIp = clientIp(req);
    if (await adminThrottled(secStore, gateIp)) {
      await logSecurityEvent(secStore, "admin_throttled", { ip: gateIp });
      return json({ ok: false, error: "too_many_attempts" }, 429, origin);
    }
    const gateKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const gateGiven = req.headers.get("x-admin-key") || "";
    if (!gateKey || !gateGiven || gateGiven !== gateKey) {
      await bumpTsList(secStore, "adminfail:ip:" + gateIp, ADMIN_WINDOW_MS);
      await logSecurityEvent(secStore, "admin_key_fail", { ip: gateIp });
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
  }

  if (path === "/join" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    // Join throttle: more than 10 joins from one IP in an hour is a bot
    // pattern, not a signup rush. Every attempt counts toward the limit.
    const joinIp = clientIp(req);
    if (await joinThrottled(secStore, joinIp)) {
      await logSecurityEvent(secStore, "join_throttled", { ip: joinIp });
      return json({ ok: false, error: "too_many_attempts" }, 429, origin);
    }
    await bumpTsList(secStore, "join:ip:" + joinIp, JOIN_WINDOW_MS);

    const name = (data.name || "").toString().trim().slice(0, 120);
    const email = (data.email || "").toString().trim().toLowerCase().slice(0, 254);
    const style = data.style === "agent" ? "agent" : "self";
    const payout = ["paypal", "venmo", "cashapp", "later"].includes(data.payout) ? data.payout : "later";
    const ref = (data.ref || "").toString().trim().slice(0, 40);
    // Optional: a password chosen at join time, stored exactly like one set
    // later through /set-password. Absent/empty means no password yet.
    const joinPassword = typeof data.password === "string" ? data.password : "";

    if (!name) return json({ ok: false, error: "name_required" }, 400, origin);
    if (!validEmail(email)) return json({ ok: false, error: "email_invalid" }, 400, origin);
    if (data.terms !== true) return json({ ok: false, error: "terms_required" }, 400, origin);
    if (joinPassword && !validPassword(joinPassword)) return json({ ok: false, error: "password_too_short" }, 400, origin);

    const existing = await store.get("email:" + email);
    if (existing) {
      // Never hand the existing member's ID back to whoever posted the
      // email — with the ID doubling as a login credential, echoing it
      // was an account-takeover path (audit P0-2). The caller just learns
      // the email is taken; recovery happens out-of-band with the owner.
      return json({ ok: false, error: "email_taken" }, 409, origin);
    }

    let memberId = null;
    for (let i = 0; i < 5 && !memberId; i++) {
      const candidate = newMemberId();
      const taken = await store.get("id:" + candidate);
      if (!taken) memberId = candidate;
    }
    if (!memberId) return json({ ok: false, error: "id_failed" }, 500, origin);

    // Optional referral: keep it only if it names a member who already exists.
    // The ref may be the referrer's ref_code (current invite links) or their
    // member ID (legacy links); either way referred_by stores the member ID.
    // (An existing-email re-join returns above and never rewrites referred_by.)
    const referredBy = ref ? await resolveRef(store, ref) : null;

    // Every member gets a public referral code of their own, indexed for
    // join-time resolution. A mint failure is not fatal — ensureRefCode
    // will generate one lazily on the member's first login/lookup.
    let refCode = null;
    for (let i = 0; i < 5 && !refCode; i++) {
      const candidate = newRefCode();
      if (!(await store.get("refcode:" + candidate))) refCode = candidate;
    }

    // Same for the public tracking code (Dec 11, 2026), indexed for SID
    // resolution. A mint failure is not fatal — ensureTrackCode will
    // generate one lazily on the member's first login/lookup.
    let trackCode = null;
    for (let i = 0; i < 5 && !trackCode; i++) {
      const candidate = newTrackCode();
      if (!(await store.get("trackcode:" + candidate))) trackCode = candidate;
    }

    // Email verification starts unverified with a single-use token. Joining
    // is still instant — nothing waits on the click; the token just lets
    // the member prove the address is theirs whenever they use the link.
    let verifyToken = null;
    for (let i = 0; i < 5 && !verifyToken; i++) {
      const candidate = newVerifyToken();
      if (!(await store.get("vtoken:" + candidate))) verifyToken = candidate;
    }

    const member = {
      member_id: memberId, name, email, style, payout,
      terms_agreed: true, joined_at: new Date().toISOString(), source: "website",
      email_verified: false,
      ...(verifyToken ? { verify_token: verifyToken } : {}),
      ...(refCode ? { ref_code: refCode } : {}),
      ...(trackCode ? { track_code: trackCode } : {}),
      ...(referredBy ? { referred_by: referredBy } : {}),
      ...(joinPassword ? { pw: await makePasswordRecord(joinPassword) } : {}),
    };
    await store.set("id:" + memberId, JSON.stringify(member));
    await store.set("email:" + email, memberId);
    if (refCode) await store.set("refcode:" + refCode, memberId);
    if (trackCode) await store.set("trackcode:" + trackCode, memberId);
    if (verifyToken) await store.set("vtoken:" + verifyToken, memberId);

    const joinSess = await mintSession(sessStore, memberId, data.remember !== false);
    await recordActivity(actStore, "login", memberId);
    // The join response is the one place both identifiers are handed over
    // together (Dec 11, 2026): the member ID (private credential) and the
    // public track_code an agent needs to build links — so an agent never
    // has to fetch the code later by putting the member ID in a URL.
    return json({ ok: true, member_id: memberId, track_code: trackCode || null, existing: false, app_url: APP_BASE + "#" + memberId, ...(joinSess ? { session_token: joinSess.token, session_expires_at: joinSess.expires_at } : {}) }, 201, origin);
  }

  if (path === "/login" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    const email = (data.email || "").toString().trim().toLowerCase().slice(0, 254);
    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    const password = typeof data.password === "string" ? data.password : "";

    // Throttle: too many recent failures for this email or from this IP and
    // every further attempt waits out the window, right or wrong.
    const secStore = getStore({ name: "security", consistency: "strong" });
    const ip = clientIp(req);
    if (await loginThrottled(secStore, email, ip)) {
      await logSecurityEvent(secStore, "login_throttled", { ip, email });
      return json({ ok: false, error: "too_many_attempts" }, 429, origin);
    }
    const fail = async (error, status) => {
      await recordLoginFailure(secStore, email, ip);
      await logSecurityEvent(secStore, "login_fail", { ip, email });
      return json({ ok: false, error }, status, origin);
    };

    if (!validEmail(email)) return fail("invalid_credentials", 401);
    const byEmail = await store.get("email:" + email);

    // Password login: email + the password the member set in Account.
    if (password) {
      if (!byEmail) return fail("invalid_credentials", 401);
      const raw = await store.get("id:" + byEmail);
      if (!raw) return fail("invalid_credentials", 401);
      const m = JSON.parse(raw);
      if (!m.pw) return json({ ok: false, error: "no_password_set" }, 401, origin);
      if (!(await checkPassword(password, m.pw))) return fail("invalid_credentials", 401);
      await clearLoginFailures(secStore, email);
      await recordActivity(actStore, "login", m.member_id);
      await ensureRefCode(store, m);
      await ensureTrackCode(store, m);
      const sess = await mintSession(sessStore, m.member_id, data.remember !== false);
      return json({ ok: true, member: { ...publicMember(m), payout: m.payout, ...(await referralInfo(store, m.member_id)) }, ...(sess ? { session_token: sess.token, session_expires_at: sess.expires_at } : {}) }, 200, origin);
    }

    // Member-ID login (the original path). One generic failure for both unknown
    // email and mismatched ID — never say which. Once the member has a password,
    // the ID alone no longer logs in: invite links used to print member IDs in
    // public, so the ID is not a secret worth trusting on its own anymore.
    if (!memberId) return fail("invalid_credentials", 401);
    if (!byEmail || byEmail !== memberId) return fail("invalid_credentials", 401);
    const raw = await store.get("id:" + memberId);
    if (!raw) return fail("invalid_credentials", 401);
    const m = JSON.parse(raw);
    if (m.pw) return json({ ok: false, error: "password_required" }, 401, origin);
    await clearLoginFailures(secStore, email);
    await recordActivity(actStore, "login", m.member_id);
    await ensureRefCode(store, m);
    await ensureTrackCode(store, m);
    const sess = await mintSession(sessStore, m.member_id, data.remember !== false);
    return json({ ok: true, member: { ...publicMember(m), payout: m.payout, ...(await referralInfo(store, m.member_id)) }, ...(sess ? { session_token: sess.token, session_expires_at: sess.expires_at } : {}) }, 200, origin);
  }


  if (path === "/session" && req.method === "GET") {
    const s = await requireSession(req, sessStore, store);
    if (!s) return json({ ok: false, error: "session_required" }, 401, origin);
    await recordActivity(actStore, "active", s.member.member_id);
    await ensureRefCode(store, s.member);
    await ensureTrackCode(store, s.member);
    return json({ ok: true, member: { ...publicMember(s.member), email: s.member.email, payout: s.member.payout, ...(await referralInfo(store, s.member.member_id)) }, session_expires_at: s.expires_at }, 200, origin);
  }

  // Store-tap logging (Dec 1, 2026): the app fires this as it opens a
  // store link or copies it — fire-and-forget with keepalive, so the
  // member never waits on it. Session-gated so the click is tied to a
  // real member; the store name comes from the app's own registry.
  if (path === "/click" && req.method === "POST") {
    const s = await requireSession(req, sessStore, store);
    if (!s) return json({ ok: false, error: "session_required" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const storeName = (data.store || "").toString().trim().slice(0, 80);
    if (!storeName) return json({ ok: false, error: "store_required" }, 400, origin);
    const kind = data.kind === "copy" ? "copy" : "open";
    await recordActivity(actStore, "click", s.member.member_id, { s: storeName, k: kind });
    return json({ ok: true }, 200, origin);
  }

  if (path === "/logout" && req.method === "POST") {
    const token = sessionTokenFrom(req);
    if (token) await sessStore.delete("sess:" + token);
    return json({ ok: true }, 200, origin);
  }

  // Change password (session-gated). Security measures: the current
  // password is required once one is set; every OTHER session is burned
  // (a password change is exactly when a stolen session should die); the
  // change is written to the security event log.
  if (path === "/change-password" && req.method === "POST") {
    const s = await requireSession(req, sessStore, store);
    if (!s) return json({ ok: false, error: "session_required" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    if (!validPassword(data.password)) return json({ ok: false, error: "password_too_short" }, 400, origin);
    const m = s.member;
    if (m.pw) {
      const current = typeof data.current_password === "string" ? data.current_password : "";
      if (!current || !(await checkPassword(current, m.pw))) {
        await logSecurityEvent(secStore, "password_change_failed", { email: m.email });
        return json({ ok: false, error: "invalid_credentials" }, 401, origin);
      }
    }
    m.pw = await makePasswordRecord(data.password);
    await store.set("id:" + m.member_id, JSON.stringify(m));
    await burnMemberSessions(sessStore, m.member_id, s.token);
    await logSecurityEvent(secStore, "password_changed", { email: m.email });
    return json({ ok: true, member_id: m.member_id, has_password: true }, 200, origin);
  }

  // Change email (session-gated). Security measures: current password
  // required once one is set; the new address starts UNVERIFIED with a
  // fresh verify token (the mail watch sends the link); a notice job is
  // queued for the OLD address so the owner hears about it out-of-band;
  // the change is written to the security event log.
  if (path === "/change-email" && req.method === "POST") {
    const s = await requireSession(req, sessStore, store);
    if (!s) return json({ ok: false, error: "session_required" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const m = s.member;
    const newEmail = (data.new_email || "").toString().trim().toLowerCase().slice(0, 254);
    if (!validEmail(newEmail)) return json({ ok: false, error: "email_invalid" }, 400, origin);
    if (newEmail === (m.email || "").toLowerCase()) return json({ ok: false, error: "email_unchanged" }, 400, origin);
    if (m.pw) {
      const current = typeof data.current_password === "string" ? data.current_password : "";
      if (!current || !(await checkPassword(current, m.pw))) {
        await logSecurityEvent(secStore, "email_change_failed", { email: m.email });
        return json({ ok: false, error: "invalid_credentials" }, 401, origin);
      }
    }
    const taken = await store.get("email:" + newEmail);
    if (taken && taken !== m.member_id) return json({ ok: false, error: "email_taken" }, 409, origin);
    const oldEmail = m.email;
    await store.set("mailjob:notice:" + m.member_id + ":" + Date.now(), JSON.stringify({
      type: "email_changed_notice", member_id: m.member_id, email: oldEmail, new_email: newEmail,
      created_at: new Date().toISOString(),
    }));
    if (m.verify_token) await store.delete("vtoken:" + m.verify_token);
    delete m.verify_token;
    let verifyToken = null;
    for (let i = 0; i < 5 && !verifyToken; i++) {
      const candidate = newVerifyToken();
      if (!(await store.get("vtoken:" + candidate))) verifyToken = candidate;
    }
    await store.delete("email:" + (oldEmail || "").toLowerCase());
    m.email = newEmail;
    m.email_verified = false;
    if (verifyToken) m.verify_token = verifyToken;
    await store.set("id:" + m.member_id, JSON.stringify(m));
    await store.set("email:" + newEmail, m.member_id);
    if (verifyToken) await store.set("vtoken:" + verifyToken, m.member_id);
    await logSecurityEvent(secStore, "email_changed", { email: newEmail });
    return json({ ok: true, member_id: m.member_id, email: newEmail, email_verified: false }, 200, origin);
  }

  // Password recovery. The request ALWAYS answers ok (no account
  // oracle). A fresh request replaces any earlier token; tokens live
  // one hour and are single-use; the link itself is delivered by the
  // owner's mail watch (the API sends no mail) through /admin/mail-jobs.
  // Requests are throttled per IP (10/hour) and per email (3/hour).
  if (path === "/forgot-password" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const email = (data.email || "").toString().trim().toLowerCase().slice(0, 254);
    const ip = clientIp(req);
    const ipList = await loadTsList(secStore, "reset:ip:" + ip, RESET_WINDOW_MS);
    if (validEmail(email) && ipList.length < 10) {
      const memberId = await store.get("email:" + email);
      if (memberId) {
        const emList = await loadTsList(secStore, "reset:email:" + email, RESET_WINDOW_MS);
        if (emList.length < 3) {
          await bumpTsList(secStore, "reset:ip:" + ip, RESET_WINDOW_MS);
          await bumpTsList(secStore, "reset:email:" + email, RESET_WINDOW_MS);
          const raw = await store.get("id:" + memberId);
          if (raw) {
            const prevRaw = await store.get("reset:" + memberId);
            if (prevRaw) { try { const prev = JSON.parse(prevRaw); if (prev.token) await store.delete("rtoken:" + prev.token); } catch { /* ignore */ } }
            const token = newSessionToken();
            const expires = Date.now() + RESET_WINDOW_MS;
            await store.set("rtoken:" + token, memberId);
            await store.set("reset:" + memberId, JSON.stringify({ token, expires_at: expires }));
            await store.set("mailjob:reset:" + memberId, JSON.stringify({
              type: "password_reset", member_id: memberId, email,
              reset_url: "https://api.strangefawkes.com/api/reset?token=" + token,
              created_at: new Date().toISOString(), expires_at: new Date(expires).toISOString(),
            }));
            await logSecurityEvent(secStore, "password_reset_requested", { email });
          }
        }
      }
    }
    return json({ ok: true }, 200, origin);
  }

  if (path === "/reset-password" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    if (!validPassword(data.password)) return json({ ok: false, error: "password_too_short" }, 400, origin);
    const token = (data.token || "").toString().trim();
    const memberId = token ? await store.get("rtoken:" + token) : null;
    if (!memberId) return json({ ok: false, error: "invalid_token" }, 400, origin);
    const recRaw = await store.get("reset:" + memberId);
    let rec = null;
    if (recRaw) { try { rec = JSON.parse(recRaw); } catch { rec = null; } }
    if (!rec || rec.token !== token || !rec.expires_at || rec.expires_at <= Date.now()) {
      await store.delete("rtoken:" + token);
      await store.delete("reset:" + memberId);
      return json({ ok: false, error: "invalid_token" }, 400, origin);
    }
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_token" }, 400, origin);
    const m = JSON.parse(raw);
    m.pw = await makePasswordRecord(data.password);
    await store.set("id:" + memberId, JSON.stringify(m));
    await store.delete("rtoken:" + token);
    await store.delete("reset:" + memberId);
    await store.delete("mailjob:reset:" + memberId);
    await burnMemberSessions(sessStore, memberId, null);
    await clearLoginFailures(secStore, m.email);
    await logSecurityEvent(secStore, "password_reset", { email: m.email });
    return json({ ok: true }, 200, origin);
  }

  if (path === "/reset" && req.method === "GET") {
    const page = (status, title, inner) => new Response(
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>" + title + " — Dark Money</title></head>" +
      "<body style=\"margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0e1420;color:#e8edf5\">" +
      "<main style=\"max-width:430px;margin:12vh auto 0;padding:28px 24px;text-align:center\">" +
      "<h1 style=\"font-size:1.5rem;margin:0 0 12px\">" + title + "</h1>" + inner +
      "</main></body></html>",
      { status, headers: { "Content-Type": "text/html; charset=utf-8", ...cors(origin) } }
    );
    const token = (url.searchParams.get("token") || "").trim();
    let valid = false;
    if (/^[A-Za-z0-9]{32}$/.test(token)) {
      const memberId = await store.get("rtoken:" + token);
      if (memberId) {
        const recRaw = await store.get("reset:" + memberId);
        if (recRaw) { try { const rec = JSON.parse(recRaw); valid = rec.token === token && rec.expires_at > Date.now(); } catch { valid = false; } }
      }
    }
    if (!valid) {
      return page(404, "Link not recognized", "<p style=\"color:#aeb9c9;line-height:1.55\">This reset link is invalid or has expired. Request a fresh one from the app's login screen.</p>");
    }
    const form =
      "<p style=\"color:#aeb9c9;line-height:1.55;margin:0 0 18px\">Choose a new password for your Dark Money account.</p>" +
      "<input id=\"np\" type=\"password\" placeholder=\"New password (8+ characters)\" autocomplete=\"new-password\" style=\"width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #33415c;background:#141d2e;color:#e8edf5;margin-bottom:10px\">" +
      "<input id=\"np2\" type=\"password\" placeholder=\"Repeat it\" autocomplete=\"new-password\" style=\"width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #33415c;background:#141d2e;color:#e8edf5;margin-bottom:14px\">" +
      "<button id=\"go\" style=\"padding:12px 22px;border:0;border-radius:10px;background:#c9a227;color:#14100a;font-weight:700;cursor:pointer\">Set new password</button>" +
      "<p id=\"msg\" style=\"color:#aeb9c9;line-height:1.55;margin:14px 0 0\"></p>" +
      "<script>var T=" + JSON.stringify(token) + ";document.getElementById('go').addEventListener('click',function(){var p1=document.getElementById('np').value||'',p2=document.getElementById('np2').value||'',msg=document.getElementById('msg');if(p1.length<8){msg.textContent='Use at least 8 characters.';return;}if(p1!==p2){msg.textContent='The two passwords don\'t match.';return;}fetch('/api/reset-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:T,password:p1})}).then(function(r){return r.json();}).then(function(j){if(j&&j.ok){msg.textContent='Password changed. Open the Dark Money app and log in with your new password.';}else{msg.textContent='That link no longer works — request a fresh reset from the app.';}}).catch(function(){msg.textContent='Could not reach the service — try again in a moment.';});});</" + "script>";
    return page(200, "Reset your password", form);
  }

  if (path === "/set-password" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    if (!validPassword(data.password)) return json({ ok: false, error: "password_too_short" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    const m = JSON.parse(raw);
    // Security fix (Nov 24, 2026): the member ID is printed as the sid on
    // every link a member generates, so it can no longer be the ONLY proof
    // for changing the account's password. The caller must also give the
    // email on the account, and — once a password exists — the current
    // password. Before this, anyone holding a member's ID could replace
    // their password and lock them out of the password path.
    const email = (data.email || "").toString().trim().toLowerCase().slice(0, 254);
    if (!email || email !== (m.email || "").toLowerCase()) return json({ ok: false, error: "email_mismatch" }, 401, origin);
    if (m.pw) {
      const current = typeof data.current_password === "string" ? data.current_password : "";
      if (!current) return json({ ok: false, error: "current_password_required" }, 401, origin);
      if (!(await checkPassword(current, m.pw))) return json({ ok: false, error: "invalid_credentials" }, 401, origin);
    }
    m.pw = await makePasswordRecord(data.password);
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, member_id: memberId, has_password: true }, 200, origin);
  }

  if (path === "/member" && req.method === "GET") {
    const memberId = url.searchParams.get("id");
    // The ?email= form is an existence check ONLY (audit P0-1): it used to
    // resolve an email to the member's name + ID with no auth, and the ID
    // is a login credential — an identity oracle. It now answers just
    // whether the address is registered, nothing else.
    if (!memberId && url.searchParams.get("email") !== null) {
      const email = (url.searchParams.get("email") || "").trim().toLowerCase();
      const found = email ? await store.get("email:" + email) : null;
      return json({ ok: true, existing: !!found }, 200, origin);
    }
    if (!memberId) return json({ ok: false, error: "not_found" }, 404, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "not_found" }, 404, origin);
    const m = JSON.parse(raw);
    await ensureRefCode(store, m);
    await ensureTrackCode(store, m);
    // Public fields only (publicMember) — no email, no payout method, and
    // no referralInfo (referred members' first names stay on the
    // authenticated login/session payloads only). The payload carries the
    // member's public tracking code (Dec 11, 2026): public by design, and
    // this route is how the MCP server translates a member ID it was
    // handed into the tracking code its links must use.
    return json({ ok: true, member: { ...publicMember(m) } }, 200, origin);
  }

  // Resend the email-confirmation link. Session-gated: a signed-in,
  // not-yet-verified member asks for a fresh copy, delivered by the
  // owner's mail watch through /admin/mail-jobs (the API sends no mail
  // itself) — the same pipe as password resets. One pending job per
  // member; a repeat tap while one is queued just answers ok.
  if (path === "/resend-verification" && req.method === "POST") {
    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    const m = sess.member;
    if (m.email_verified) return json({ ok: true, already_verified: true }, 200, origin);
    const token = await ensureVerifyToken(store, m);
    if (!token) return json({ ok: false, error: "verify_unavailable" }, 500, origin);
    const jobKey = "mailjob:verify:" + m.member_id;
    const existing = await store.get(jobKey);
    if (!existing) {
      await store.set(jobKey, JSON.stringify({
        type: "verify_email", member_id: m.member_id, email: m.email,
        verify_url: "https://api.strangefawkes.com/api/verify?token=" + token,
        created_at: new Date().toISOString(),
      }));
    }
    return json({ ok: true, queued: !existing }, 200, origin);
  }

  if (path === "/verify" && req.method === "GET") {
    const page = (status, title, message) => new Response(
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>" + title + " — Dark Money</title></head>" +
      "<body style=\"margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0e1420;color:#e8edf5\">" +
      "<main style=\"max-width:430px;margin:12vh auto 0;padding:28px 24px;text-align:center\">" +
      "<h1 style=\"font-size:1.5rem;margin:0 0 12px\">" + title + "</h1>" +
      "<p style=\"color:#aeb9c9;line-height:1.55;margin:0 0 22px\">" + message + "</p>" +
      "<a href=\"" + APP_BASE + "\" style=\"display:inline-block;padding:12px 22px;border-radius:10px;background:#c9a227;color:#14100a;font-weight:700;text-decoration:none\">Open Dark Money</a>" +
      "</main></body></html>",
      { status, headers: { "Content-Type": "text/html; charset=utf-8", ...cors(origin) } }
    );
    const token = (url.searchParams.get("token") || "").trim();
    let memberId = token ? await store.get("vtoken:" + token) : null;
    if (!memberId && token) {
      // Fall back to a scan in case an index entry is missing.
      const listing = await store.list({ prefix: "id:" });
      for (const blob of listing.blobs) {
        const rawRec = await store.get(blob.key);
        if (!rawRec) continue;
        try {
          const rec = JSON.parse(rawRec);
          if (rec.verify_token === token) { memberId = rec.member_id; break; }
        } catch { /* skip corrupt record */ }
      }
    }
    if (!memberId) {
      return page(404, "Link not recognized", "This verification link is invalid or has already been used. If you still need to verify your email, ask Dark Money to send you a fresh link.");
    }
    const raw = await store.get("id:" + memberId);
    if (!raw) {
      return page(404, "Link not recognized", "This verification link is invalid or has already been used. If you still need to verify your email, ask Dark Money to send you a fresh link.");
    }
    const m = JSON.parse(raw);
    m.email_verified = true;
    delete m.verify_token;
    await store.set("id:" + memberId, JSON.stringify(m));
    await store.delete("vtoken:" + token);
    return page(200, "Email verified — you're all set", "Thanks — your email address is confirmed for your Dark Money membership. You can head back to the app.");
  }

  if (path === "/admin/security-events" && req.method === "GET") {
    // The security event log (see logSecurityEvent): recent throttle/guard
    // events plus per-type counts for the last hour and last 24 hours, so
    // the owner's watch can spot attack patterns at a glance. ?hours=N
    // (default 24, max 168) controls how far back the event list reaches.
    let hours = Number(url.searchParams.get("hours") || 24);
    if (!Number.isFinite(hours) || hours <= 0) hours = 24;
    if (hours > 168) hours = 168;
    const now = Date.now();
    const events = await loadSecurityEvents(secStore, now - hours * 3600 * 1000);
    const tally = (list) => {
      const counts = {};
      for (const e of list) counts[e.type] = (counts[e.type] || 0) + 1;
      return counts;
    };
    return json({
      ok: true,
      hours,
      counts_1h: tally(events.filter((e) => e.ts >= now - 3600 * 1000)),
      counts_24h: tally(events.filter((e) => e.ts >= now - 24 * 3600 * 1000)),
      events,
    }, 200, origin);
  }

  if (path === "/admin/activity" && req.method === "GET") {
    // Daily member activity (see recordActivity): logins, daily actives
    // and store clicks per Chicago day, plus the loyalty streak picture —
    // how many streaks are live right now and the highest ones. ?days=N
    // (default 14, max 60) controls how many days come back.
    let days = Number(url.searchParams.get("days") || 14);
    if (!Number.isFinite(days) || days <= 0) days = 14;
    if (days > 60) days = 60;
    const labels = {};
    const membersAll = [];
    const memberListing = await store.list({ prefix: "id:" });
    for (const blob of memberListing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try { const m = JSON.parse(raw); labels[m.member_id] = { name: m.name || "", style: m.style || "" }; membersAll.push(m); } catch { /* skip corrupt record */ }
    }
    const today = chicagoToday();
    // Joins per Chicago day, split by how the member arrived (a
    // referred_by on the record = came via a referral; none = direct).
    const chicagoDayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(iso));
    const joinsByDay = {};
    for (const m of membersAll) {
      if (!m.joined_at) continue;
      const d = chicagoDayOf(m.joined_at);
      if (!joinsByDay[d]) joinsByDay[d] = { total: 0, referral: 0, organic: 0 };
      joinsByDay[d].total += 1;
      if (m.referred_by) joinsByDay[d].referral += 1; else joinsByDay[d].organic += 1;
    }
    // Loyalty records, read once: they feed both the per-day check-in
    // counts (from each record's day history) and the streak picture.
    const checkinsByDay = {};
    const loyaltyRecs = [];
    const loyaltyListing = await store.list({ prefix: "loyalty:" });
    for (const blob of loyaltyListing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try {
        const rec = JSON.parse(raw);
        loyaltyRecs.push({ member_id: blob.key.slice("loyalty:".length), rec });
        for (const d of loyaltyDates(rec)) checkinsByDay[d] = (checkinsByDay[d] || 0) + 1;
      } catch { /* skip corrupt record */ }
    }
    const out = [];
    for (let i = 0; i < days; i++) {
      const day = shiftDay(today, -i);
      const rec = await loadActDay(actStore, day);
      const clicksByStore = {};
      const clicksByMember = {};
      for (const c of rec.clicks) {
        clicksByStore[c.s] = (clicksByStore[c.s] || 0) + 1;
        clicksByMember[c.m] = (clicksByMember[c.m] || 0) + 1;
      }
      out.push({
        date: day,
        joins: (joinsByDay[day] || {}).total || 0,
        joins_referral: (joinsByDay[day] || {}).referral || 0,
        joins_organic: (joinsByDay[day] || {}).organic || 0,
        checkins: checkinsByDay[day] || 0,
        logins: rec.logins.length,
        login_members: [...new Set(rec.logins.map((e) => e.m))],
        active_count: rec.actives.length,
        active_members: rec.actives,
        clicks: rec.clicks.length,
        clicks_by_store: clicksByStore,
        clicks_by_member: clicksByMember,
      });
    }
    // Streaks: a streak is live when its last check-in was today or
    // yesterday (Chicago) — the same lapse rule loyaltyView applies.
    const streaks = [];
    for (const entry of loyaltyRecs) {
      const rec = entry.rec;
      const live = !!rec.last_date && rec.last_date >= shiftDay(today, -1) && (rec.streak || 0) > 0;
      streaks.push({ member_id: entry.member_id, streak: rec.streak || 0, last_date: rec.last_date || null, total_checkins: rec.total_checkins || 0, live });
    }
    streaks.sort((a, b) => b.streak - a.streak);
    // Referrals: who brought members in. "qualified" = the referred
    // member has at least one confirmed or paid purchase — the same
    // bar the referral bonus uses.
    const allMembers = membersAll;
    const refTotals = {};
    for (const m of allMembers) {
      if (m.referred_by) refTotals[m.referred_by] = (refTotals[m.referred_by] || 0) + 1;
    }
    const refTop = [];
    for (const rid of Object.keys(refTotals)) {
      let qualified = 0;
      for (const m of allMembers) {
        if (m.referred_by !== rid) continue;
        const pRaw = await store.get("purchases:" + m.member_id);
        if (!pRaw) continue;
        try { const ps = JSON.parse(pRaw); if (Array.isArray(ps) && ps.some((p) => p.status === "confirmed" || p.status === "paid")) qualified++; } catch { /* skip corrupt record */ }
      }
      refTop.push({ member_id: rid, total: refTotals[rid], qualified });
    }
    refTop.sort((a, b) => b.total - a.total || b.qualified - a.qualified);
    // Unverified members: signed up but never confirmed their email —
    // they cannot be paid out until they do.
    const unverifiedIds = allMembers.filter((m) => !m.email_verified).map((m) => m.member_id);
    // Money picture across every member's purchase snapshot:
    // confirmed = owed to members now, pending = in flight, paid = out.
    const balances = { confirmed_owed: 0, pending: 0, paid: 0 };
    for (const m of allMembers) {
      const pRaw = await store.get("purchases:" + m.member_id);
      if (!pRaw) continue;
      try {
        const ps = JSON.parse(pRaw);
        if (!Array.isArray(ps)) continue;
        for (const p of ps) {
          const share = typeof p.member_share === "number" ? p.member_share : 0;
          if (p.status === "confirmed") balances.confirmed_owed += share;
          else if (p.status === "pending") balances.pending += share;
          else if (p.status === "paid") balances.paid += share;
        }
      } catch { /* skip corrupt record */ }
    }
    balances.confirmed_owed = Math.round(balances.confirmed_owed * 100) / 100;
    balances.pending = Math.round(balances.pending * 100) / 100;
    balances.paid = Math.round(balances.paid * 100) / 100;
    return json({
      ok: true,
      days: out,
      streaks: { active_count: streaks.filter((s) => s.live).length, top: streaks.slice(0, 10) },
      referrals: { members_with_referrals: refTop.length, top: refTop.slice(0, 10) },
      unverified: { count: unverifiedIds.length, member_ids: unverifiedIds },
      balances,
      member_labels: labels,
    }, 200, origin);
  }

  if (path === "/admin/members" && req.method === "GET") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    const listing = await store.list({ prefix: "id:" });
    const members = [];
    for (const blob of listing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try { members.push(JSON.parse(raw)); } catch { /* skip corrupt record */ }
    }
    members.sort((a, b) => (b.joined_at || "").localeCompare(a.joined_at || ""));
    const totals = { by_style: {}, by_payout: {}, joined_today: 0 };
    // "Today" in the business's timezone (America/Chicago), not UTC.
    const chicagoDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(iso));
    const today = chicagoDay(new Date().toISOString());
    for (const m of members) {
      totals.by_style[m.style] = (totals.by_style[m.style] || 0) + 1;
      totals.by_payout[m.payout] = (totals.by_payout[m.payout] || 0) + 1;
      if (m.joined_at && chicagoDay(m.joined_at) === today) totals.joined_today += 1;
    }
    for (const m of members) {
      m.has_password = !!m.pw;
      m.email_verified = !!m.email_verified;
      if (!m.email_verified) {
        // Mint a verify token for members who don't have one yet (records
        // that predate verification, or a failed join-time mint) so the
        // owner can send the link manually. ensureVerifyToken persists the
        // FULL record, so it must run before pw is stripped just below.
        const tok = await ensureVerifyToken(store, m);
        if (tok) m.verify_url = "https://api.strangefawkes.com/api/verify?token=" + tok;
      } else {
        delete m.verify_token;
      }
      delete m.pw; // password hashes never leave the server, not even to the owner view
      let rec = null;
      const recRaw = await store.get("loyalty:" + m.member_id);
      if (recRaw) { try { rec = JSON.parse(recRaw); } catch { rec = null; } }
      m._loyalty_rec = rec;
    }
    // Referral counts in a single pass over the loaded records (referred_by is
    // already on each record; first names only, matching the member payloads).
    const byReferrer = {};
    for (const m of members) {
      if (m.referred_by) (byReferrer[m.referred_by] = byReferrer[m.referred_by] || []).push(m);
    }
    // Members holding at least one confirmed/paid purchase, in a single pass
    // over the purchase snapshots — the referral bonus counts only those.
    const confirmedBuyers = new Set();
    const pListing = await store.list({ prefix: "purchases:" });
    for (const blob of pListing.blobs) {
      const pRaw = await store.get(blob.key);
      if (!pRaw) continue;
      try {
        const purchases = JSON.parse(pRaw);
        if (Array.isArray(purchases) && purchases.some((p) => p.status === "confirmed" || p.status === "paid")) {
          confirmedBuyers.add(blob.key.slice("purchases:".length));
        }
      } catch { /* skip corrupt record */ }
    }
    for (const m of members) {
      const list = byReferrer[m.member_id] || [];
      m.referral_count = list.length;
      m.referrals = list.map((r) => ({
        name: (r.name || "").trim().split(/\s+/)[0] || "", joined_at: r.joined_at || null,
      }));
      const qualified = list.filter((r) => confirmedBuyers.has(r.member_id)).length;
      m.loyalty = loyaltyView(m._loyalty_rec, null, qualified, list.length);
      delete m._loyalty_rec;
    }
    return json({ ok: true, count: members.length, totals, members }, 200, origin);
  }

  if (path === "/payout-request" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    const m = JSON.parse(raw);

    // Security fix (Nov 24, 2026): a payout request must come with the
    // email on the account, not the member ID alone — the ID is printed
    // as the sid on every link a member generates. (The payout itself is
    // still protected by the emailed payout-code check at payment time.)
    // Redesign (Nov 25, 2026): a valid session for this member is the
    // normal proof; the email match remains as a transition fallback for
    // app copies cached before sessions shipped.
    const sess = await requireSession(req, sessStore, store);
    if (!(sess && sess.member.member_id === memberId)) {
      const email = (data.email || "").toString().trim().toLowerCase().slice(0, 254);
      if (!email || email !== (m.email || "").toLowerCase()) return json({ ok: false, error: "email_mismatch" }, 401, origin);
    }

    // Payout policy (James, Dec 1, 2026): the account email must be
    // confirmed before a payout can be requested.
    if (!m.email_verified) return json({ ok: false, error: "email_not_verified" }, 403, origin);

    // One open request per member — a second tap returns the existing request.
    const existingRaw = await store.get("payout:" + memberId);
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw);
        if (existing.status === "requested") {
          return json({ ok: true, existing: true, requested_at: existing.requested_at }, 200, origin);
        }
      } catch { /* fall through and record a fresh request */ }
    }

    const record = {
      member_id: memberId, name: m.name, email: m.email, payout: m.payout,
      requested_at: new Date().toISOString(), status: "requested",
    };
    await store.set("payout:" + memberId, JSON.stringify(record));
    return json({ ok: true, existing: false, requested_at: record.requested_at }, 201, origin);
  }

  if (path === "/admin/payout-requests" && req.method === "GET") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    const listing = await store.list({ prefix: "payout:" });
    const requests = [];
    for (const blob of listing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try { requests.push(JSON.parse(raw)); } catch { /* skip corrupt record */ }
    }
    requests.sort((a, b) => (a.requested_at || "").localeCompare(b.requested_at || ""));
    return json({ ok: true, count: requests.length, requests }, 200, origin);
  }

  if (path === "/admin/payout-sent" && req.method === "POST") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    const raw = await store.get("payout:" + memberId);
    if (!raw) return json({ ok: false, error: "not_found" }, 404, origin);
    const record = JSON.parse(raw);
    record.status = "sent";
    record.sent_at = new Date().toISOString();
    await store.set("payout:" + memberId, JSON.stringify(record));
    return json({ ok: true, member_id: memberId, sent_at: record.sent_at }, 200, origin);
  }

  // Payout identity codes (audit P0-3): before paying, the owner generates
  // a one-off 6-digit code here and sends it to the member's stored email.
  // The member quotes it back from that address — proof the payout request
  // really comes from the account's owner. The code lives only on the
  // member record (admin-visible) and in this route's response; it never
  // appears in publicMember or any login payload.
  if (path === "/admin/payout-code" && req.method === "POST") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    const m = JSON.parse(raw);
    const code = String((crypto.getRandomValues(new Uint32Array(1))[0] % 900000) + 100000);
    m.payout_code = code;
    m.payout_code_expires = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    m.payout_code_used = false;
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, code, expires: m.payout_code_expires }, 200, origin);
  }

  if (path === "/admin/payout-code-clear" && req.method === "POST") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    const m = JSON.parse(raw);
    delete m.payout_code;
    delete m.payout_code_expires;
    delete m.payout_code_used;
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, member_id: memberId }, 200, origin);
  }

  if (path === "/checkin" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    // The body's member_id must be the session's own member (Dec 11, 2026):
    // the member ID is a login credential, never a write key on its own.
    if (data.member_id && (data.member_id || "").toString().trim() !== sess.member.member_id) {
      return json({ ok: false, error: "session_required" }, 401, origin);
    }
    const memberId = sess.member.member_id;
    const date = (data.date || "").toString().trim().slice(0, 10);
    if (!validDay(date)) return json({ ok: false, error: "invalid_date" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);

    const { rec, already } = await applyCheckin(store, memberId, date);
    const rq = await qualifiedReferralCount(store, memberId);
    const view = loyaltyView(rec, date, rq.qualified, rq.total);
    return json({ ok: true, already_checked_in: already, ...view }, 200, origin);
  }

  if (path === "/loyalty" && req.method === "GET") {
    const sess = await requireSession(req, sessStore, store);
    const askedId = (url.searchParams.get("id") || "").trim();
    // The check-in side effect is the sensitive part (Dec 11, 2026): a dated
    // read records the day's check-in ONLY for the session's own member.
    // Without a matching session this route serves the read-only loyalty
    // view for the named member and records nothing — a bare member ID in
    // a URL can look, but it cannot check anyone in.
    const memberId = askedId || (sess ? sess.member.member_id : "");
    if (!memberId) return json({ ok: false, error: "session_required" }, 401, origin);
    const ownSession = !!sess && sess.member.member_id === memberId;
    const date = (url.searchParams.get("date") || "").trim().slice(0, 10);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "not_found" }, 404, origin);
    let rec = null;
    const recRaw = await store.get("loyalty:" + memberId);
    if (recRaw) { try { rec = JSON.parse(recRaw); } catch { rec = null; } }
    // Automatic check-in (James, Dec 9, 2026): a loyalty read carrying the
    // member's local date records that day's check-in first — showing up is
    // checking in. Idempotent per day via applyCheckin. Own session only
    // (Dec 11, 2026) — see the note above.
    let autoCheckedIn = false;
    if (ownSession && validDay(date) && (!rec || rec.last_date !== date)) {
      const applied = await applyCheckin(store, memberId, date);
      rec = applied.rec;
      autoCheckedIn = !applied.already;
    }
    const rq = await qualifiedReferralCount(store, memberId);
    return json({ ok: true, member_id: memberId, checked_in_automatically: autoCheckedIn, ...loyaltyView(rec, validDay(date) ? date : null, rq.qualified, rq.total) }, 200, origin);
  }

  if (path === "/purchases" && req.method === "GET") {
    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    // Owner-only (Dec 11, 2026): a named ?id= must be the session's own
    // member — the member ID is a login credential, not a read key, so it
    // never authorizes this route by itself.
    const askedId = (url.searchParams.get("id") || "").trim();
    if (askedId && askedId !== sess.member.member_id) return json({ ok: false, error: "session_required" }, 401, origin);
    const memberId = sess.member.member_id;
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "not_found" }, 404, origin);
    let purchases = [];
    const pRaw = await store.get("purchases:" + memberId);
    if (pRaw) { try { const parsed = JSON.parse(pRaw); if (Array.isArray(parsed)) purchases = parsed; } catch { purchases = []; } }
    const bonusRows = (await loadTierBonuses(store, memberId)).map((b) => ({
      id: b.id, store: "Tier bonus", date: b.date || null, sale_amount: 0,
      commission: 0, member_share: b.amount || 0, status: "confirmed",
      tier_bonus: true, referred_member: b.referred_member || null,
    }));
    const allRows = purchases.concat(bonusRows);
    const totals = { pending: 0, confirmed: 0, paid: 0 };
    for (const p of allRows) {
      if (totals[p.status] !== undefined) totals[p.status] = Math.round((totals[p.status] + (p.member_share || 0)) * 100) / 100;
    }
    return json({ ok: true, member_id: memberId, purchases: allRows, totals }, 200, origin);
  }

  if (path === "/clicks" && req.method === "GET") {
    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    const memberId = sess.member.member_id;
    const out = [];
    for (let i = 0; i < 14; i++) {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() - i * 86400000));
      const rec = await loadActDay(actStore, day);
      for (const c of rec.clicks) if (c && c.m === memberId) out.push({ store: c.s || "", kind: c.k || "open", ts: c.ts || 0 });
    }
    out.sort((a, b) => b.ts - a.ts);
    return json({ ok: true, member_id: memberId, clicks: out.slice(0, 50) }, 200, origin);
  }

  if (path === "/admin/purchases" && req.method === "POST") {
    const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    if (!adminKey || !given || given !== adminKey) {
      return json({ ok: false, error: "unauthorized" }, 401, origin);
    }
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim().slice(0, 40);
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    if (!Array.isArray(data.purchases) || data.purchases.length > 500) {
      return json({ ok: false, error: "invalid_purchases" }, 400, origin);
    }
    const money = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; };
    const clean = data.purchases.map((p, i) => {
      const commission = money(p && p.commission);
      return {
        id: (p && p.id ? String(p.id) : "purchase_" + (i + 1)).slice(0, 80),
        store: (p && p.store ? String(p.store) : "Store").slice(0, 120),
        date: validDay(p && p.date) ? p.date : null,
        sale_amount: money(p && p.sale_amount),
        commission,
        // Hard cap (James, Nov 24, 2026): a member's share on a purchase can
        // never exceed 100% of that purchase's commission (the cashback).
        member_share: Math.min(money(p && p.member_share), commission),
        status: ["pending", "confirmed", "paid", "reversed"].includes(p && p.status) ? p.status : "pending",
      };
    });
    await store.set("purchases:" + memberId, JSON.stringify(clean));
    await applyFounding(store, memberId);
    await applyTierBonuses(store, memberId);
    return json({ ok: true, member_id: memberId, count: clean.length }, 200, origin);
  }

  // ---------------- Offerwalls (Play & Earn) ----------------
  // AdGem v2 (GET) server postbacks. Verification follows AdGem's docs:
  // HMAC-SHA256 over the full request URL minus the `verifier` parameter,
  // query rebuilt in its original order with RFC 3986 encoding, keyed with
  // the property's Postback Key. Conversions dedupe on transaction_id —
  // AdGem retries a postback up to 3 times and a retry describes the same
  // conversion. A verified reward postback appends a pending record to the
  // member's purchases (commission = the payout AdGem pays us; member_share
  // = the member's current loyalty share of it, capped at the commission —
  // the same hard cap as shopping). Confirmation happens later, when the
  // network's monthly payment actually lands (the wallet rules sketch,
  // Dec 9, 2026); reversals land as status flips on the same record id.
  const owStore = getStore({ name: "offerwall", consistency: "strong" });
  // Local helpers (the Local section's isAdmin/money2 are declared further
  // down the handler — const TDZ — so this block carries its own).
  const owIsAdmin = () => {
    const k = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
    const given = req.headers.get("x-admin-key") || "";
    return !!k && !!given && given === k;
  };
  const owMoney = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

  function rfc3986(s) {
    return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  }
  async function hmacSha256Hex(key, msg) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function timingSafeEq(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  if (path === "/admin/offerwall-config" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const network = (data.network || "").toString().trim().slice(0, 20);
    const postbackKey = (data.postback_key || "").toString().trim().slice(0, 200);
    if (!/^[a-z0-9_-]+$/.test(network) || !postbackKey) return json({ ok: false, error: "invalid_config" }, 400, origin);
    const cfgObj = { postback_key: postbackKey, set_at: new Date().toISOString() };
    if (data.placement_id) cfgObj.placement_id = data.placement_id.toString().trim().slice(0, 40);
    if (data.app_key) cfgObj.app_key = data.app_key.toString().trim().slice(0, 200);
    await owStore.set("config:" + network, JSON.stringify(cfgObj));
    return json({ ok: true, network }, 200, origin);
  }

  // ---------------- Affiliate network commission feed (Dec 16, 2026) ----------------
  // Tokens for the Awin/CJ APIs live in the "networkfeed" Blobs store,
  // seeded here — the same secret-seeding pattern as offerwall-config.
  // Token values are write-only: no route returns them, nothing logs
  // them. The sync itself lives at module scope (runCommissionSyncShared)
  // so the daily scheduled function shares it.
  const feedStore = getStore({ name: "networkfeed", consistency: "strong" });

  if (path === "/admin/network-config" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const network = (data.network || "").toString().trim().toLowerCase();
    const token = (data.token || "").toString().trim().slice(0, 2000);
    if (!["awin", "cj"].includes(network) || !token) return json({ ok: false, error: "invalid_config" }, 400, origin);
    await feedStore.set("config:" + network, JSON.stringify({ token, set_at: new Date().toISOString() }));
    return json({ ok: true, network }, 200, origin);
  }

  if (path === "/admin/network-config" && req.method === "GET") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const networks = [];
    for (const network of ["awin", "cj"]) {
      let configured = false;
      let setAt = null;
      const cfgRaw = await feedStore.get("config:" + network);
      if (cfgRaw) {
        try { const cfg = JSON.parse(cfgRaw); configured = !!cfg.token; setAt = cfg.set_at || null; } catch { configured = false; }
      }
      networks.push({ network, configured, set_at: setAt });
    }
    return json({ ok: true, networks }, 200, origin);
  }

  if (path === "/admin/commission-sync" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const run = await runCommissionSyncShared();
    return json({ ok: true, run }, 200, origin);
  }

  if (path === "/admin/commission-sync-runs" && req.method === "GET") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const listing = await feedStore.list({ prefix: "run:" });
    const runs = [];
    for (const blob of listing.blobs) {
      const rawRun = await feedStore.get(blob.key);
      if (!rawRun) continue;
      try { runs.push(JSON.parse(rawRun)); } catch { /* skip corrupt record */ }
    }
    runs.sort((a, b) => (b.started_at || "").localeCompare(a.started_at || ""));
    return json({ ok: true, count: runs.length, runs: runs.slice(0, 20) }, 200, origin);
  }

  if (path === "/admin/offerwall-events" && req.method === "GET") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const listing = await owStore.list({ prefix: "event:" });
    const events = [];
    for (const blob of listing.blobs) {
      const rawEv = await owStore.get(blob.key);
      if (!rawEv) continue;
      try { events.push(JSON.parse(rawEv)); } catch { /* skip corrupt record */ }
    }
    events.sort((a, b) => (b.received_at || "").localeCompare(a.received_at || ""));
    return json({ ok: true, count: events.length, events: events.slice(0, 100) }, 200, origin);
  }

  if (path === "/admin/offerwall-block" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim();
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    let m;
    try { m = JSON.parse(raw); } catch { return json({ ok: false, error: "corrupt_member" }, 500, origin); }
    m.offerwall_blocked = data.blocked !== false;
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, member_id: memberId, offerwall_blocked: m.offerwall_blocked }, 200, origin);
  }

  // Creator accounts (Dec 13, 2026): an ordinary member account whose
  // record carries tier_table "creator" — the tier ladder is the ONLY
  // difference. Setting "member" clears the flag.
  if (path === "/admin/tier-table" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim();
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const table = data.tier_table === "creator" ? "creator" : "member";
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    let m; try { m = JSON.parse(raw); } catch { return json({ ok: false, error: "corrupt_member" }, 500, origin); }
    if (table === "creator") m.tier_table = "creator"; else delete m.tier_table;
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, member_id: memberId, tier_table: table }, 200, origin);
  }

  // Test accounts (Dec 18, 2026): house test accounts stay in the registry
  // but carry is_test on the member record — they never consume a founding
  // slot (see countFoundingTaken), and member counts reported to James
  // exclude them.
  if (path === "/admin/test-flag" && req.method === "POST") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const memberId = (data.member_id || "").toString().trim();
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    let m; try { m = JSON.parse(raw); } catch { return json({ ok: false, error: "corrupt_member" }, 500, origin); }
    if (data.is_test === false) delete m.is_test; else m.is_test = true;
    await store.set("id:" + memberId, JSON.stringify(m));
    return json({ ok: true, member_id: memberId, is_test: !!m.is_test }, 200, origin);
  }

  if (path === "/admin/tier-bonuses" && req.method === "GET") {
    if (!owIsAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const memberId = (url.searchParams.get("member_id") || "").trim();
    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const bonuses = await loadTierBonuses(store, memberId);
    const total = Math.round(bonuses.reduce((a, b) => a + (b.amount || 0), 0) * 100) / 100;
    return json({ ok: true, member_id: memberId, bonuses, total }, 200, origin);
  }

  if (path === "/offerwall/adgem/postback" && req.method === "GET") {
    const okText = () => new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
    const params = {};
    for (const [k, v] of url.searchParams.entries()) params[k] = v;
    const txId = (params.transaction_id || "").toString().trim().slice(0, 80);
    if (!txId) return json({ ok: false, error: "missing_transaction_id" }, 400, origin);
    const eventKey = "event:adgem:" + txId;
    const priorRaw = await owStore.get(eventKey);
    if (priorRaw) {
      try { if (JSON.parse(priorRaw).credited) return okText(); } catch { /* fall through and reprocess */ }
    }
    const recordEvent = async (ev) => {
      if (priorRaw) return;
      await owStore.set(eventKey, JSON.stringify({ network: "adgem", transaction_id: txId, received_at: new Date().toISOString(), ...ev }));
    };

    let postbackKey = "";
    const cfgRaw = await owStore.get("config:adgem");
    if (cfgRaw) { try { postbackKey = JSON.parse(cfgRaw).postback_key || ""; } catch { postbackKey = ""; } }
    if (!postbackKey) {
      // No key seeded yet (property not yet submitted): record the raw
      // event for the audit trail but credit nothing — money only ever
      // moves on a verified postback.
      await recordEvent({ verified: false, credited: false, reason: "no_key_configured", player_id: params.player_id || null, payout: params.payout || null });
      return okText();
    }

    const verifier = (params.verifier || "").toString().trim().toLowerCase();
    const parts = [];
    for (const [k, v] of url.searchParams.entries()) {
      if (k === "verifier") continue;
      parts.push(rfc3986(k) + "=" + rfc3986(v));
    }
    const signedUrl = url.protocol + "//" + url.host + url.pathname + "?" + parts.join("&");
    const expected = await hmacSha256Hex(postbackKey, signedUrl);
    if (!verifier || !timingSafeEq(expected, verifier)) {
      await recordEvent({ verified: false, credited: false, reason: "bad_verifier", player_id: params.player_id || null, payout: params.payout || null });
      return json({ ok: false, error: "invalid_verifier" }, 403, origin);
    }

    // Verified from here on.
    if ((params.nonpayable_install_goal || "").toString() === "true") {
      await recordEvent({ verified: true, credited: false, type: "install", player_id: params.player_id || null });
      return okText();
    }
    // Tracking codes (Dec 11, 2026): the wall URL now carries the member's
    // public tracking code (dmt_…) as player_id, not the member ID. Resolve
    // either form to the member ID before crediting — resolveSid still
    // accepts a legacy member ID, so a wall configured before this change
    // keeps working. Events keep the raw player_id alongside the resolved
    // member_id, as before.
    const rawPlayerId = (params.player_id || "").toString().trim();
    const payout = owMoney(params.payout);
    const memberId = rawPlayerId ? await resolveSid(store, rawPlayerId) : null;
    if (!memberId || !(payout > 0)) {
      await recordEvent({ verified: true, credited: false, reason: "unknown_player_or_zero_payout", player_id: params.player_id || null, payout: params.payout || null });
      return okText();
    }
    const memberRaw = await store.get("id:" + memberId);
    if (!memberRaw) {
      await recordEvent({ verified: true, credited: false, reason: "unknown_player", player_id: rawPlayerId, payout });
      return okText();
    }
    let memberRec = null;
    try { memberRec = JSON.parse(memberRaw); } catch { memberRec = null; }
    if (memberRec && memberRec.offerwall_blocked) {
      // Household lockout (James, Dec 9, 2026): a blocked member never
      // earns from the wall. The publisher's own household stays out of
      // the offerwall economy entirely, so its traffic can never read as
      // self-dealing to the network. The app also hides Play & Earn for
      // blocked members (publicMember carries the flag).
      await recordEvent({ verified: true, credited: false, reason: "offerwall_blocked", player_id: rawPlayerId, payout });
      return okText();
    }
    const pRaw = await store.get("purchases:" + memberId);
    let purchases = [];
    if (pRaw) { try { const parsed = JSON.parse(pRaw); if (Array.isArray(parsed)) purchases = parsed; } catch { purchases = []; } }
    const recId = "adgem:" + txId;
    if (purchases.some((p) => p && p.id === recId)) {
      await recordEvent({ verified: true, credited: true, duplicate: true, member_id: memberId, payout });
      return okText();
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    let loyRec = null;
    const loyRaw = await store.get("loyalty:" + memberId);
    if (loyRaw) { try { loyRec = JSON.parse(loyRaw); } catch { loyRec = null; } }
    const rq = await qualifiedReferralCount(store, memberId);
    const sharePct = loyaltyView(loyRec, todayStr, rq.qualified, rq.total).share_pct;
    const memberShare = Math.min(Math.round(payout * sharePct) / 100, payout);
    purchases.push({
      id: recId,
      store: "Play & Earn — AdGem",
      date: todayStr,
      sale_amount: 0,
      commission: payout,
      member_share: memberShare,
      status: "pending",
      source: "adgem",
      campaign_id: (params.campaign_id || "").toString().slice(0, 40) || null,
      goal_id: (params.goal_id || "").toString().slice(0, 40) || null,
    });
    await store.set("purchases:" + memberId, JSON.stringify(purchases));
    await applyFounding(store, memberId);
    await applyTierBonuses(store, memberId);
    await recordEvent({ verified: true, credited: true, member_id: memberId, payout, member_share: memberShare, share_pct: sharePct });
    return okText();
  }

  // ---------------- Torox offerwall (Play & Earn, Dec 13, 2026) ----------------
  // Mirrors the AdGem pipeline above: verify BEFORE crediting, record every
  // hit in the audit log, dedupe on the sender's conversion id, credit as
  // pending at the member's current share, confirm when Torox's payment
  // lands. Torox specifics (publisher integration guide): postbacks are GET
  // with sig = MD5(oid + "-" + user_id + "-" + KEY), KEY = the placement's
  // secret key (seeded via /admin/offerwall-config as postback_key, with
  // placement_id + app_key alongside); postbacks originate only from
  // 44.212.211.226; answer "1" on success, "0" on failure (Torox retries
  // 5x, then emails the conversion). `amount` is virtual-currency units —
  // NEVER credit it; `payout` is the USD revenue Torox pays us and is the
  // commission. A reversal postback carries a negative payout under a NEW
  // conversion id; it flips the matching pending record to reversed.
  function md5hex(input) {
    // Compact public-domain-style MD5 (RSA Data Security algorithm), needed
    // because WebCrypto has no MD5. Operates on the UTF-8 bytes of input.
    const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    const K = [];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
    const bytes = [...new TextEncoder().encode(input)];
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const rotl = (x, c) => ((x << c) | (x >>> (32 - c))) >>> 0;
    for (let off = 0; off < bytes.length; off += 64) {
      const M = [];
      for (let j = 0; j < 16; j++) M[j] = (bytes[off + j * 4] | (bytes[off + j * 4 + 1] << 8) | (bytes[off + j * 4 + 2] << 16) | (bytes[off + j * 4 + 3] << 24)) >>> 0;
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        const tmp = D; D = C; C = B;
        B = (B + rotl((A + F + K[i] + M[g]) >>> 0, S[i])) >>> 0;
        A = tmp;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const le = (n) => [0, 8, 16, 24].map((s) => ((n >>> s) & 0xff).toString(16).padStart(2, "0")).join("");
    return le(a0) + le(b0) + le(c0) + le(d0);
  }

  if (path === "/offerwall/torox/postback" && req.method === "GET") {
    const one = () => new Response("1", { status: 200, headers: { "content-type": "text/plain" } });
    const zero = () => new Response("0", { status: 200, headers: { "content-type": "text/plain" } });
    const params = {};
    for (const [k, v] of url.searchParams.entries()) params[k] = v;
    const txId = (params.id || "").toString().trim().slice(0, 80);
    if (!txId) return zero();
    const eventKey = "event:torox:" + txId;
    const priorRaw = await owStore.get(eventKey);
    if (priorRaw) {
      try { if (JSON.parse(priorRaw).credited || JSON.parse(priorRaw).reversed) return one(); } catch { /* reprocess */ }
    }
    const recordEvent = async (ev) => {
      if (priorRaw) return;
      await owStore.set(eventKey, JSON.stringify({ network: "torox", transaction_id: txId, received_at: new Date().toISOString(), ...ev }));
    };
    const clientIp = (req.headers.get("x-nf-client-connection-ip") || "").trim();
    if (clientIp && clientIp !== "44.212.211.226") {
      await recordEvent({ verified: false, credited: false, reason: "ip_not_allowlisted", ip: clientIp, user_id: params.user_id || null });
      return zero();
    }
    let cfg = null;
    const cfgRaw = await owStore.get("config:torox");
    if (cfgRaw) { try { cfg = JSON.parse(cfgRaw); } catch { cfg = null; } }
    const secretKey = (cfg && cfg.postback_key) || "";
    if (!secretKey) {
      await recordEvent({ verified: false, credited: false, reason: "no_key_configured", user_id: params.user_id || null, payout: params.payout || null });
      return one();
    }
    const oid = (params.oid || "").toString().trim();
    const rawUserId = (params.user_id || "").toString().trim();
    const sig = (params.sig || "").toString().trim().toLowerCase();
    const expected = md5hex(oid + "-" + rawUserId + "-" + secretKey);
    if (!sig || !timingSafeEq(expected, sig)) {
      await recordEvent({ verified: false, credited: false, reason: "bad_sig", user_id: params.user_id || null, payout: params.payout || null });
      return zero();
    }
    // Verified from here on.
    const payout = owMoney(params.payout);
    const memberId = rawUserId ? await resolveSid(store, rawUserId) : null;
    if (!memberId || !Number.isFinite(payout) || payout === 0) {
      await recordEvent({ verified: true, credited: false, reason: "unknown_player_or_zero_payout", user_id: rawUserId, payout: params.payout || null });
      return one();
    }
    const memberRaw = await store.get("id:" + memberId);
    if (!memberRaw) {
      await recordEvent({ verified: true, credited: false, reason: "unknown_player", user_id: rawUserId, payout });
      return one();
    }
    let memberRec = null;
    try { memberRec = JSON.parse(memberRaw); } catch { memberRec = null; }
    if (memberRec && memberRec.offerwall_blocked) {
      await recordEvent({ verified: true, credited: false, reason: "offerwall_blocked", user_id: rawUserId, payout });
      return one();
    }
    const pRaw = await store.get("purchases:" + memberId);
    let purchases = [];
    if (pRaw) { try { const parsed = JSON.parse(pRaw); if (Array.isArray(parsed)) purchases = parsed; } catch { purchases = []; } }
    const todayStr = new Date().toISOString().slice(0, 10);
    if (payout < 0) {
      // Reversal: flip the matching still-pending Torox record (same offer,
      // same commission magnitude) to reversed; the clawback rule applies.
      const target = purchases.find((p) => p && p.source === "torox" && p.status === "pending" && (p.campaign_id || "") === oid && Math.abs((p.commission || 0) + payout) < 0.005);
      if (target) {
        target.status = "reversed";
        await store.set("purchases:" + memberId, JSON.stringify(purchases));
        await applyFounding(store, memberId);
        await applyTierBonuses(store, memberId);
        await recordEvent({ verified: true, credited: false, reversed: true, member_id: memberId, payout, reversed_id: target.id });
      } else {
        await recordEvent({ verified: true, credited: false, reversed: false, reason: "reversal_no_match", member_id: memberId, payout });
      }
      return one();
    }
    const recId = "torox:" + txId;
    if (purchases.some((p) => p && p.id === recId)) {
      await recordEvent({ verified: true, credited: true, duplicate: true, member_id: memberId, payout });
      return one();
    }
    let loyRec = null;
    const loyRaw = await store.get("loyalty:" + memberId);
    if (loyRaw) { try { loyRec = JSON.parse(loyRaw); } catch { loyRec = null; } }
    const rq = await qualifiedReferralCount(store, memberId);
    const sharePct = loyaltyView(loyRec, todayStr, rq.qualified, rq.total).share_pct;
    const memberShare = Math.min(Math.round(payout * sharePct) / 100, payout);
    purchases.push({
      id: recId,
      store: "Play & Earn — Torox",
      date: todayStr,
      sale_amount: 0,
      commission: payout,
      member_share: memberShare,
      status: "pending",
      source: "torox",
      campaign_id: oid.slice(0, 40) || null,
      goal_id: null,
    });
    await store.set("purchases:" + memberId, JSON.stringify(purchases));
    await applyFounding(store, memberId);
    await applyTierBonuses(store, memberId);
    await recordEvent({ verified: true, credited: true, member_id: memberId, payout, member_share: memberShare, share_pct: sharePct });
    return one();
  }

  if (path === "/offerwall/torox/session" && req.method === "POST") {
    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const m = sess.member;
    if (m.offerwall_blocked) return json({ ok: false, error: "offerwall_blocked" }, 403, origin);
    let cfg = null;
    const cfgRaw = await owStore.get("config:torox");
    if (cfgRaw) { try { cfg = JSON.parse(cfgRaw); } catch { cfg = null; } }
    if (!cfg || !cfg.placement_id || !cfg.app_key) return json({ ok: false, error: "not_configured" }, 503, origin);
    const uid = (m.track_code || m.member_id || "").toString();
    let wallUrl = null;
    try {
      const resp = await fetch("https://api.wall.torox.io/partner/session?placement_id=" + encodeURIComponent(cfg.placement_id) + "&token=" + encodeURIComponent(cfg.app_key), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ player: { uid } }),
      });
      const data = await resp.json().catch(() => null);
      if (data && data.ok && typeof data.wall_url === "string") wallUrl = data.wall_url;
    } catch { wallUrl = null; }
    if (!wallUrl) return json({ ok: false, error: "torox_session_failed" }, 502, origin);
    return json({ ok: true, wall_url: wallUrl }, 200, origin);
  }

  // ---------------- Local (brick-and-mortar) ----------------
  const localStore = getStore({ name: "local", consistency: "strong" });
  const adminKey = (typeof Netlify !== "undefined" && Netlify.env && Netlify.env.get("ADMIN_KEY")) || process.env.ADMIN_KEY || "";
  const isAdmin = () => {
    const given = req.headers.get("x-admin-key") || "";
    return !!adminKey && !!given && given === adminKey;
  };
  const money2 = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

  async function loadBusinesses() {
    const rawBiz = await localStore.get("businesses");
    if (!rawBiz) return [];
    try { const parsed = JSON.parse(rawBiz); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  function publicBusiness(b) {
    return {
      id: b.id, name: b.name, category: b.category || "", address: b.address || "",
      lat: b.lat, lng: b.lng, rate_pct: b.rate_pct,
      member_pct: Math.round(b.rate_pct * 0.7 * 100) / 100, blurb: b.blurb || "",
    };
  }
  async function loadClaims() {
    const listing = await localStore.list({ prefix: "claim:" });
    const claims = [];
    for (const blob of listing.blobs) {
      const rawClaim = await localStore.get(blob.key);
      if (!rawClaim) continue;
      try { claims.push(JSON.parse(rawClaim)); } catch { /* skip corrupt record */ }
    }
    claims.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    return claims;
  }

  // Receipt photos are the privacy-sensitive part of a claim, so they are
  // only kept for 30 days after the claim is decided. The claim record
  // itself (amounts, status, receipt_hash) is kept forever — it is the
  // audit trail, and the hash is what blocks duplicate claims.
  const RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  function receiptDeleteAfterMs(claim) {
    // When this decided claim's receipt photo becomes eligible for deletion.
    if (claim.receipt_delete_after) {
      const t = Date.parse(claim.receipt_delete_after);
      if (Number.isFinite(t)) return t;
    }
    // Claims decided before the retention stamp existed: decision + 30 days,
    // falling back to creation + 30 days when no decision time was recorded.
    const basis = claim.decided_at || claim.created_at;
    const t = basis ? Date.parse(basis) : NaN;
    return Number.isFinite(t) ? t + RECEIPT_RETENTION_MS : NaN;
  }
  async function sweepOldReceipts(store) {
    // Lazy retention sweep: delete receipt blobs for decided claims past
    // their 30-day window and mark the claim receipt_deleted. Pending
    // claims are never touched. Fully error-swallowing — a sweep failure
    // must never break the request that triggered it.
    try {
      const now = Date.now();
      const listing = await store.list({ prefix: "claim:" });
      for (const blob of listing.blobs) {
        try {
          const rawClaim = await store.get(blob.key);
          if (!rawClaim) continue;
          let claim;
          try { claim = JSON.parse(rawClaim); } catch { continue; }
          if (!claim || claim.status === "pending" || claim.receipt_deleted) continue;
          const due = receiptDeleteAfterMs(claim);
          if (!Number.isFinite(due) || now < due) continue;
          const id = claim.id || blob.key.slice("claim:".length);
          await store.delete("receipt:" + id);
          claim.receipt_deleted = true;
          if (!claim.receipt_delete_after) claim.receipt_delete_after = new Date(due).toISOString();
          await store.set(blob.key, JSON.stringify(claim));
        } catch { /* skip this claim; never break the sweep */ }
      }
    } catch { /* sweep is best-effort only */ }
  }


  // Pending outgoing mail (password-reset links, email-change notices).
  // The owner's mail watch reads these, sends from the business mailbox,
  // and marks each sent. The API itself sends no mail.
  if (path === "/admin/mail-jobs" && req.method === "GET") {
    const listing = await store.list({ prefix: "mailjob:" });
    const jobs = [];
    for (const blob of listing.blobs) {
      const raw = await store.get(blob.key);
      if (!raw) continue;
      try { jobs.push({ key: blob.key, ...JSON.parse(raw) }); } catch { /* skip corrupt record */ }
    }
    return json({ ok: true, count: jobs.length, jobs }, 200, origin);
  }

  if (path === "/admin/mail-jobs-sent" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const key = (data.key || "").toString();
    if (!key.startsWith("mailjob:")) return json({ ok: false, error: "invalid_job" }, 400, origin);
    await store.delete(key);
    return json({ ok: true }, 200, origin);
  }

  // Full-fidelity backup (format 2): every key of the members and local
  // stores, exactly as stored — password hashes, verify tokens, loyalty,
  // purchases, payout queue, claims and receipts included. A restore is
  // /admin/import writing the same keys back. Sessions and security logs
  // are deliberately NOT exported: sessions should not survive a
  // restore, and the logs are ephemeral.
  if (path === "/admin/export" && req.method === "GET") {
    const dump = async (st) => {
      const out = {};
      const listing = await st.list({ prefix: "" });
      for (const blob of listing.blobs) {
        const v = await st.get(blob.key);
        if (v !== null && v !== undefined) out[blob.key] = v;
      }
      return out;
    };
    return json({ ok: true, format: 2, exported_at: new Date().toISOString(), stores: { members: await dump(store), local: await dump(localStore) } }, 200, origin);
  }

  if (path === "/admin/import" && req.method === "POST") {
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const storesIn = data && data.stores;
    if (!storesIn || typeof storesIn !== "object") return json({ ok: false, error: "invalid_import" }, 400, origin);
    const targets = { members: store, local: localStore };
    const counts = {};
    for (const name of Object.keys(targets)) {
      const entries = storesIn[name];
      if (!entries || typeof entries !== "object") continue;
      const keys = Object.keys(entries);
      if (keys.length > 5000) return json({ ok: false, error: "invalid_import" }, 400, origin);
      let n = 0;
      for (const k of keys) {
        await targets[name].set(k, typeof entries[k] === "string" ? entries[k] : JSON.stringify(entries[k]));
        n++;
      }
      counts[name] = n;
    }
    return json({ ok: true, counts }, 200, origin);
  }

  if (path === "/local/businesses" && req.method === "GET") {
    const businesses = (await loadBusinesses()).filter((b) => b.active !== false).map(publicBusiness);
    return json({ ok: true, businesses }, 200, origin);
  }

  if (path === "/local/claim" && req.method === "POST") {
    await sweepOldReceipts(localStore);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    const memberId = sess.member.member_id;
    // The app sends its session token on this call (authHeaders in app.html),
    // and the body's member_id must be the session's own member (Dec 11, 2026).
    if (data.member_id && (data.member_id || "").toString().trim() !== memberId) {
      return json({ ok: false, error: "session_required" }, 401, origin);
    }
    const businessId = (data.business_id || "").toString().trim().slice(0, 60);
    const amount = money2(data.amount);
    const receipt = typeof data.receipt === "string" ? data.receipt : "";

    if (!/^dm_[A-Za-z0-9]{10}$/.test(memberId)) return json({ ok: false, error: "invalid_member" }, 400, origin);
    const memberRaw = await store.get("id:" + memberId);
    if (!memberRaw) return json({ ok: false, error: "invalid_member" }, 404, origin);
    const member = JSON.parse(memberRaw);

    const business = (await loadBusinesses()).find((b) => b.id === businessId && b.active !== false);
    if (!business) return json({ ok: false, error: "business_not_found" }, 404, origin);
    if (!Number.isFinite(amount) || amount < 0.01 || amount > 10000) {
      return json({ ok: false, error: "invalid_amount" }, 400, origin);
    }
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(receipt) || receipt.length > 2000000) {
      return json({ ok: false, error: "receipt_required" }, 400, origin);
    }

    // One claim per receipt photo, ever: fingerprint the photo data and refuse
    // a second live claim carrying the same fingerprint.
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(receipt));
    const receiptHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const allClaims = await loadClaims();
    const dupe = allClaims.find((c) => c.receipt_hash === receiptHash && c.status !== "rejected");
    if (dupe) return json({ ok: false, error: "receipt_already_claimed" }, 409, origin);

    let claimId = null;
    for (let i = 0; i < 5 && !claimId; i++) {
      const candidate = "lc_" + newMemberId().slice(3);
      if (!(await localStore.get("claim:" + candidate))) claimId = candidate;
    }
    if (!claimId) return json({ ok: false, error: "id_failed" }, 500, origin);

    const commission = Math.round(amount * business.rate_pct) / 100;
    const claim = {
      id: claimId, member_id: memberId, member_name: member.name || "",
      business_id: business.id, business_name: business.name,
      amount, rate_pct: business.rate_pct,
      // Hard cap (James, Nov 24, 2026): a member's share on a purchase can
      // never exceed 100% of that purchase's commission (the cashback).
      commission, member_share: Math.min(Math.round(commission * 70) / 100, commission),
      status: "pending", created_at: new Date().toISOString(), receipt_hash: receiptHash,
    };
    await localStore.set("receipt:" + claimId, receipt);
    await localStore.set("claim:" + claimId, JSON.stringify(claim));
    return json({ ok: true, claim }, 201, origin);
  }

  if (path === "/local/claims" && req.method === "GET") {
    const sess = await requireSession(req, sessStore, store);
    if (!sess) return json({ ok: false, error: "session_required" }, 401, origin);
    // Owner-only (Dec 11, 2026): a named ?id= must be the session's own
    // member — the member ID is a login credential, not a read key, so it
    // never authorizes this route by itself.
    const askedId = (url.searchParams.get("id") || "").trim();
    if (askedId && askedId !== sess.member.member_id) return json({ ok: false, error: "session_required" }, 401, origin);
    const memberId = sess.member.member_id;
    const raw = await store.get("id:" + memberId);
    if (!raw) return json({ ok: false, error: "not_found" }, 404, origin);
    const claims = (await loadClaims())
      .filter((c) => c.member_id === memberId)
      .map((c) => ({
        id: c.id, business_name: c.business_name, amount: c.amount, rate_pct: c.rate_pct,
        member_share: c.member_share, status: c.status, created_at: c.created_at,
      }));
    const totals = { pending: 0, approved: 0 };
    for (const c of claims) {
      if (c.status === "pending") totals.pending = Math.round((totals.pending + c.member_share) * 100) / 100;
      if (c.status === "approved") totals.approved = Math.round((totals.approved + c.member_share) * 100) / 100;
    }
    return json({ ok: true, member_id: memberId, claims, totals }, 200, origin);
  }

  if (path === "/admin/local-businesses" && req.method === "GET") {
    if (!isAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    return json({ ok: true, businesses: await loadBusinesses() }, 200, origin);
  }

  if (path === "/admin/local-businesses" && req.method === "POST") {
    if (!isAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    if (!Array.isArray(data.businesses) || data.businesses.length > 200) {
      return json({ ok: false, error: "invalid_businesses" }, 400, origin);
    }
    const clean = [];
    for (const b of data.businesses) {
      const id = (b && b.id ? String(b.id) : "").trim().slice(0, 60);
      const name = (b && b.name ? String(b.name) : "").trim().slice(0, 120);
      const lat = Number(b && b.lat), lng = Number(b && b.lng), rate = Number(b && b.rate_pct);
      if (!/^lb_[a-z0-9][a-z0-9-]{1,50}$/.test(id) || !name) return json({ ok: false, error: "invalid_business" }, 400, origin);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        return json({ ok: false, error: "invalid_business" }, 400, origin);
      }
      if (!Number.isFinite(rate) || rate <= 0 || rate > 50) return json({ ok: false, error: "invalid_business" }, 400, origin);
      clean.push({
        id, name, category: String(b.category || "").slice(0, 60), address: String(b.address || "").slice(0, 200),
        lat, lng, rate_pct: Math.round(rate * 100) / 100, blurb: String(b.blurb || "").slice(0, 300),
        active: b.active !== false,
      });
    }
    await localStore.set("businesses", JSON.stringify(clean));
    return json({ ok: true, count: clean.length }, 200, origin);
  }

  if (path === "/admin/local-claims" && req.method === "GET") {
    if (!isAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    await sweepOldReceipts(localStore);
    const claims = await loadClaims();
    return json({ ok: true, count: claims.length, claims }, 200, origin);
  }

  if (path === "/admin/local-receipt" && req.method === "GET") {
    if (!isAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    const claimId = (url.searchParams.get("id") || "").trim();
    if (!/^lc_[A-Za-z0-9]{10}$/.test(claimId)) return json({ ok: false, error: "invalid_claim" }, 400, origin);
    const receipt = await localStore.get("receipt:" + claimId);
    if (!receipt) return json({ ok: false, error: "not_found" }, 404, origin);
    return json({ ok: true, claim_id: claimId, receipt }, 200, origin);
  }

  if (path === "/admin/local-claim-decide" && req.method === "POST") {
    if (!isAdmin()) return json({ ok: false, error: "unauthorized" }, 401, origin);
    let data;
    try { data = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
    const claimId = (data.claim_id || "").toString().trim().slice(0, 40);
    const decision = data.decision === "approve" ? "approved" : data.decision === "reject" ? "rejected" : null;
    if (!/^lc_[A-Za-z0-9]{10}$/.test(claimId) || !decision) return json({ ok: false, error: "invalid_claim" }, 400, origin);
    const claimRaw = await localStore.get("claim:" + claimId);
    if (!claimRaw) return json({ ok: false, error: "not_found" }, 404, origin);
    const claim = JSON.parse(claimRaw);
    if (claim.status !== "pending") return json({ ok: true, claim, already_decided: true }, 200, origin);
    claim.status = decision;
    if (!claim.decided_at) claim.decided_at = new Date().toISOString();
    // The receipt photo is deleted 30 days after the decision (lazy sweep).
    claim.receipt_delete_after = new Date(new Date(claim.decided_at).getTime() + RECEIPT_RETENTION_MS).toISOString();
    await localStore.set("claim:" + claimId, JSON.stringify(claim));

    if (decision === "approved") {
      // Credit the member: append a confirmed purchase to their snapshot.
      // If the business never pays, reverse it through /admin/purchases —
      // the standard clawback path.
      let purchases = [];
      const pRaw = await store.get("purchases:" + claim.member_id);
      if (pRaw) { try { const parsed = JSON.parse(pRaw); if (Array.isArray(parsed)) purchases = parsed; } catch { purchases = []; } }
      if (!purchases.some((p) => p.id === claim.id)) {
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(claim.created_at));
        purchases.push({
          id: claim.id, store: claim.business_name + " (Local)", date: day,
          sale_amount: claim.amount, commission: claim.commission,
          member_share: claim.member_share, status: "confirmed",
        });
        await store.set("purchases:" + claim.member_id, JSON.stringify(purchases));
        await applyFounding(store, claim.member_id);
      }
    }
    return json({ ok: true, claim }, 200, origin);
  }

  return json({ ok: false, error: "route_not_found" }, 404, origin);
};
