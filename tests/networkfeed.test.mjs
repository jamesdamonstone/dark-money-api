// Standalone tests for the commission-feed pure helpers
// (netlify/functions/networkfeed.mjs). Plain node, no framework:
//   node tests/networkfeed.test.mjs
import assert from "node:assert/strict";
import { awinStatus, cjStatus, normalizeAwinTx, normalizeCjRecord, mergePurchaseRows } from "../netlify/functions/networkfeed.mjs";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok - " + name); };

// --- Awin status mapping ---
t("awin approved -> confirmed", () => assert.equal(awinStatus("approved"), "confirmed"));
t("awin PENDING (query shape, uppercase) -> pending", () => assert.equal(awinStatus("PENDING"), "pending"));
t("awin declined -> reversed", () => assert.equal(awinStatus("declined"), "reversed"));
t("awin deleted -> reversed", () => assert.equal(awinStatus("deleted"), "reversed"));
t("awin unknown -> pending (never confirm on an unknown word)", () => assert.equal(awinStatus("whatever"), "pending"));

// --- CJ status mapping ---
t("cj closed -> confirmed", () => assert.equal(cjStatus({ actionStatus: "closed", pubCommissionAmountUsd: "5.00" }), "confirmed"));
t("cj locked -> confirmed", () => assert.equal(cjStatus({ actionStatus: "locked", pubCommissionAmountUsd: "5.00" }), "confirmed"));
t("cj new -> pending", () => assert.equal(cjStatus({ actionStatus: "new", pubCommissionAmountUsd: "5.00" }), "pending"));
t("cj extended -> pending", () => assert.equal(cjStatus({ actionStatus: "extended", pubCommissionAmountUsd: "5.00" }), "pending"));
t("cj validationStatus DECLINED -> reversed even when closed", () => assert.equal(cjStatus({ actionStatus: "closed", validationStatus: "DECLINED", pubCommissionAmountUsd: "5.00" }), "reversed"));
t("cj negative commission (correction) -> reversed", () => assert.equal(cjStatus({ actionStatus: "new", pubCommissionAmountUsd: "-5.00" }), "reversed"));

// --- Awin normalization: legacy transactions shape ---
t("awin legacy tx normalizes (clickRefs.clickRef, {amount} objects, commissionStatus)", () => {
  const n = normalizeAwinTx({
    id: 259630312, advertiserId: 7052, campaign: "Some Store",
    commissionStatus: "pending",
    commissionAmount: { amount: 5.59, currency: "GBP" },
    saleAmount: { amount: 55.96, currency: "GBP" },
    clickRefs: { clickRef: "dmt_ABCDEFGHIJ", clickRef2: "x" },
    transactionDate: "2017-02-20T22:04:00",
  });
  assert.deepEqual(n, {
    id: "awin_259630312", sid: "dmt_ABCDEFGHIJ", storeName: "Some Store",
    advertiserId: "7052", date: "2017-02-20", sale: 55.96, commission: 5.59, status: "pending",
  });
});

// --- Awin normalization: transaction-query shape ---
t("awin query WITH transactionId normalizes to the transaction row id (commission field, plain clickRef)", () => {
  const n = normalizeAwinTx({
    id: "8812301", enquiryId: "100231", advertiserId: "1002", advertiserName: "MyTestShop.com",
    status: "DECLINED", clickRef: "dm_ABCDEFGHIJ",
    saleAmount: { amount: "80.00", currency: "EUR" },
    commission: { amount: "4.00", currency: "EUR" },
    transactionId: "3401234567", transactionDate: "2026-09-10T09:41:00Z",
  });
  assert.equal(n.id, "awin_3401234567");
  assert.equal(n.sid, "dm_ABCDEFGHIJ");
  assert.equal(n.commission, 4.00);
  assert.equal(n.status, "reversed");
});
t("awin query WITHOUT transactionId is skipped (not yet a sale)", () => {
  assert.equal(normalizeAwinTx({ id: "8812345", enquiryId: "100245", status: "PENDING", commission: { amount: "6.28" }, saleAmount: { amount: "125.50" } }), null);
});

// --- CJ normalization ---
t("cj record normalizes (shopperId wins over deprecated sid, USD string amounts)", () => {
  const n = normalizeCjRecord({
    commissionId: "2292067663", advertiserId: "12345", advertiserName: "Visit Canada",
    actionStatus: "closed", validationStatus: "ACCEPTED", original: true,
    eventDate: "2018-05-03T22:31:48Z", postingDate: "2018-05-03T22:31:48Z",
    saleAmountUsd: "75.474", pubCommissionAmountUsd: "7.781",
    shopperId: "dmt_ABCDEFGHIJ", sid: "legacy-should-not-win",
  });
  assert.deepEqual(n, {
    id: "cj_2292067663", sid: "dmt_ABCDEFGHIJ", storeName: "Visit Canada",
    advertiserId: "12345", date: "2018-05-03", sale: 75.47, commission: 7.78, status: "confirmed",
  });
});
t("cj record falls back to sid when shopperId absent", () => {
  const n = normalizeCjRecord({ commissionId: "1", actionStatus: "new", pubCommissionAmountUsd: "1.00", saleAmountUsd: "10.00", sid: "dm_ABCDEFGHIJ", eventDate: "2026-01-01T00:00:00Z" });
  assert.equal(n.sid, "dm_ABCDEFGHIJ");
});

// --- Row merge / dedupe ---
const baseRow = { id: "awin_1", store: "Store", date: "2026-12-01", sale_amount: 50, commission: 5, member_share: 3.5, status: "pending", source: "awin", advertiser_id: "7052" };
t("merge appends a new row and preserves existing rows (offerwall/manual survive)", () => {
  const existing = [{ id: "adgem:tx9", store: "Play & Earn — AdGem", commission: 2, member_share: 1.4, status: "pending" }];
  const { rows, action } = mergePurchaseRows(existing, baseRow);
  assert.equal(action, "new");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "adgem:tx9");
});
t("merge with identical row is unchanged (idempotent re-sync)", () => {
  const { rows, action } = mergePurchaseRows([baseRow], { ...baseRow });
  assert.equal(action, "unchanged");
  assert.equal(rows.length, 1);
});
t("merge updates in place when status flips pending -> confirmed", () => {
  const { rows, action } = mergePurchaseRows([baseRow], { ...baseRow, status: "confirmed" });
  assert.equal(action, "updated");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "confirmed");
});
t("merge does not mutate the input array", () => {
  const existing = [baseRow];
  mergePurchaseRows(existing, { ...baseRow, id: "cj_9" });
  assert.equal(existing.length, 1);
});

console.log("\n" + passed + " tests passed");
