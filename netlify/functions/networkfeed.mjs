// Dark Money — affiliate network commission feed: pure helpers.
// No imports, no I/O: everything here is unit-testable in plain node
// (tests/networkfeed.test.mjs). The sync orchestration lives in api.mjs
// (it needs the members store, resolveSid, loyaltyView and
// applyTierBonuses, which are api.mjs module scope).
//
// Field verification (Dec 16, 2026, from the networks' public docs):
// Awin — TWO endpoints exist and they are NOT the same thing:
//   * Legacy transactions list (success.awin.com "Publisher API: GET
//     transactions (list)"; help.awin.com "Get List of Transactions"):
//     GET https://api.awin.com/publishers/{publisherId}/transactions/
//     ?startDate&endDate&timezone (max 31-day range). Response is an
//     array: { id, advertiserId, campaign, commissionStatus
//     ("pending"|"approved"|"declined"|"deleted"),
//     commissionAmount: {amount, currency}, saleAmount: {amount,
//     currency}, clickRefs: { clickRef, clickRef2, ... },
//     transactionDate }. This is where tracked sales actually live.
//   * New public API transaction-QUERIES (help.awin.com "List
//     transaction queries (publishers)", OpenAPI at
//     GET /v1/publishers/{publisherId}/transaction-queries on
//     https://api.awin.com/public): despite the name these are the
//     publisher's ENQUIRIES (claims for untracked/incorrect sales), NOT
//     the transaction list. Cursor-paginated ({results, nextPageToken},
//     params transactionDateGte/transactionDateLt, limit, pageToken).
//     Item: { id, enquiryId, advertiserId, advertiserName, status
//     ("PENDING"|"APPROVED"|"DECLINED"), clickRef (plain string),
//     saleAmount: {amount, currency}, commission: {amount, currency}
//     (note: "commission", not "commissionAmount"), transactionDate,
//     transactionId (present only once the query is linked to a real
//     tracked transaction) }. An enquiry with no transactionId is not
//     yet a sale and is skipped; one with a transactionId normalizes to
//     the same row id as the legacy transaction, so the two sources
//     dedupe against each other.
// CJ — Commission Detail API (docs.cj.com "Commission Detail API" +
// "Schema Reference"): POST https://commissions.api.cj.com/query,
// GraphQL publisherCommissions(forPublishers: [CID] (required),
// sinceEventDate, beforeEventDate, sinceCommissionId) ->
// { count, maxCommissionId, payloadComplete, records[] }; page with
// sinceCommissionId = maxCommissionId until payloadComplete; max
// 31 days per query, max 10,000 commissions per call. Record fields
// used: commissionId, advertiserId, advertiserName, actionStatus,
// validationStatus, original, eventDate, postingDate, saleAmountUsd,
// pubCommissionAmountUsd, shopperId, sid. The SID we put on links
// arrives in `shopperId` (the current field); `sid` is its deprecated
// alias holding the same value — read shopperId first, fall back to
// sid. Amounts are DecimalNumber (JSON strings) in USD.

export function nfMoney(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

// Awin amounts arrive as {amount, currency} objects on both endpoints;
// accept a bare number/string too so a shape drift degrades to a value,
// not a crash.
export function awinAmount(v) {
  if (v && typeof v === "object") return nfMoney(v.amount);
  return nfMoney(v);
}

// Status mapping — Awin (house rule, conservative):
//   approved -> confirmed (advertiser validated; commission payable)
//   pending  -> pending
//   declined -> reversed
//   deleted  -> reversed
//   anything else -> pending (never confirm on an unknown word)
export function awinStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (s === "approved") return "confirmed";
  if (s === "declined" || s === "deleted") return "reversed";
  return "pending";
}

// Status mapping — CJ (verified vocabulary, docs.cj.com Commission
// Detail API: actionStatus is one of new | extended | locked | closed;
// validationStatus is one of PENDING | ACCEPTED | DECLINED | AUTOMATED;
// `original` is false on correction/delta records):
//   validationStatus DECLINED      -> reversed (advertiser validated
//                                     the order as fully corrected)
//   negative commission (a correction record that claws money back)
//                                  -> reversed
//   actionStatus closed            -> confirmed (prepared for payment)
//   actionStatus locked            -> confirmed (locked into the payout
//                                     cycle; can no longer be corrected
//                                     or extended — as final as closed
//                                     for our purposes; the house
//                                     "paid" status is only set when
//                                     James actually pays the member)
//   actionStatus new | extended    -> pending (still correctable)
//   anything else                  -> pending
export function cjStatus(rec) {
  if (!rec) return "pending";
  if (String(rec.validationStatus || "").toUpperCase() === "DECLINED") return "reversed";
  if (nfMoney(rec.pubCommissionAmountUsd) < 0) return "reversed";
  const s = String(rec.actionStatus || "").toLowerCase();
  if (s === "closed" || s === "locked") return "confirmed";
  return "pending";
}

// Normalize one Awin record from EITHER endpoint shape (see header)
// into the feed's common transaction shape, or return null when the
// record cannot be a creditable sale (transaction-query without a
// linked transactionId, or no id at all).
export function normalizeAwinTx(tx) {
  if (!tx || typeof tx !== "object") return null;
  const isQuery = tx.enquiryId !== undefined || tx.commission !== undefined;
  let txId = null;
  if (isQuery) {
    // A transaction-query only becomes a sale once it links to a real
    // transaction; key the row by that transaction id so it dedupes
    // against the legacy transactions list.
    txId = tx.transactionId ? String(tx.transactionId) : null;
    if (!txId) return null;
  } else {
    txId = tx.id !== undefined && tx.id !== null ? String(tx.id) : (tx.transactionId ? String(tx.transactionId) : null);
    if (!txId) return null;
  }
  const clickRef = (tx.clickRefs && (tx.clickRefs.clickRef || tx.clickRefs.clickRef1)) || tx.clickRef || "";
  return {
    id: "awin_" + txId,
    sid: String(clickRef || "").trim(),
    storeName: String(tx.advertiserName || tx.campaign || "").slice(0, 120),
    advertiserId: tx.advertiserId !== undefined && tx.advertiserId !== null ? String(tx.advertiserId) : null,
    date: typeof tx.transactionDate === "string" ? tx.transactionDate.slice(0, 10) : null,
    sale: awinAmount(tx.saleAmount),
    commission: awinAmount(tx.commissionAmount !== undefined ? tx.commissionAmount : tx.commission),
    status: awinStatus(tx.commissionStatus !== undefined ? tx.commissionStatus : tx.status),
  };
}

// Normalize one CJ PublisherCommission record into the common shape.
export function normalizeCjRecord(rec) {
  if (!rec || rec.commissionId === undefined || rec.commissionId === null) return null;
  const sid = String(rec.shopperId || rec.sid || "").trim();
  const dateRaw = typeof rec.eventDate === "string" ? rec.eventDate : (typeof rec.postingDate === "string" ? rec.postingDate : null);
  return {
    id: "cj_" + String(rec.commissionId),
    sid,
    storeName: String(rec.advertiserName || "").slice(0, 120),
    advertiserId: rec.advertiserId !== undefined && rec.advertiserId !== null ? String(rec.advertiserId) : null,
    date: dateRaw ? dateRaw.slice(0, 10) : null,
    sale: nfMoney(rec.saleAmountUsd),
    commission: nfMoney(rec.pubCommissionAmountUsd),
    status: cjStatus(rec),
  };
}

// Merge one normalized row into a member's purchases array WITHOUT
// replacing the snapshot: an existing row with the same id is updated
// in place (status/amounts can move between syncs), a new id appends,
// and every other row (offerwall, manual, local) is left untouched.
// Returns { rows, action } with action "new" | "updated" | "unchanged".
export function mergePurchaseRows(existing, row) {
  const rows = Array.isArray(existing) ? existing.slice() : [];
  const idx = rows.findIndex((p) => p && p.id === row.id);
  if (idx === -1) {
    rows.push(row);
    return { rows, action: "new" };
  }
  const prev = rows[idx];
  const changed =
    prev.status !== row.status ||
    nfMoney(prev.commission) !== nfMoney(row.commission) ||
    nfMoney(prev.sale_amount) !== nfMoney(row.sale_amount) ||
    nfMoney(prev.member_share) !== nfMoney(row.member_share) ||
    (prev.store || "") !== (row.store || "") ||
    (prev.date || null) !== (row.date || null);
  if (!changed) return { rows, action: "unchanged" };
  rows[idx] = { ...prev, ...row };
  return { rows, action: "updated" };
}
