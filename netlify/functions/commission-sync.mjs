// Dark Money — daily Awin/CJ commission-feed sync (Netlify scheduled
// function, Dec 16, 2026). Runs the exact same sync as
// POST /api/admin/commission-sync by importing it from api.mjs; the
// sync reads the network tokens from the "networkfeed" Blobs store
// directly, so no admin key or HTTP call is involved. Every run is
// audit-logged as a run record in that store (see
// GET /api/admin/commission-sync-runs).
import { runCommissionSyncShared } from "./api.mjs";

export default async () => {
  const run = await runCommissionSyncShared();
  return new Response(JSON.stringify({ ok: true, run }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

export const config = { schedule: "@daily" };
