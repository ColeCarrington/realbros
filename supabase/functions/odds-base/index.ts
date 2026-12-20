// Real Bros title odds snapshot: odds are frozen for the week. The first app to open after a week (or a playoff
// result) changes saves each team's weekly strength here; everyone then simulates from the same saved numbers,
// so title odds only move when a week ends.
// POST /functions/v1/odds-base  { key: "15|r1a|r1b|s1|s2|f", prog: number, mu: { [teamId]: number } }
// Saved to league_data row 'oddsbase' only when it is newer (higher prog) than what is stored. Returns the stored snapshot.
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
// deno-lint-ignore no-explicit-any
type Any = any;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const b: Any = await req.json();
    const key = String(b?.key || '').slice(0, 80), prog = Number(b?.prog);
    const mu: Record<string, number> = {};
    for (const [k, v] of Object.entries(b?.mu || {})) { const n = Number(v); if (/^\d{1,2}$/.test(k) && Number.isFinite(n) && n > 0 && n < 400) mu[k] = Math.round(n * 100) / 100; }
    if (!/^\d{1,2}\|/.test(key) || !Number.isFinite(prog) || Object.keys(mu).length < 2 || Object.keys(mu).length > 10) throw new Error('bad snapshot');
    const cur = await (await fetch(`${SUPABASE_URL}/rest/v1/league_data?id=eq.oddsbase&select=data`, { headers: H })).json();
    const old = Array.isArray(cur) && cur[0] ? cur[0].data : null;
    if (old && (old.key === key || Number(old.prog) >= prog)) return Response.json(old, { headers: CORS });
    const data = { key, prog, mu, at: new Date().toISOString() };
    const w = await fetch(`${SUPABASE_URL}/rest/v1/league_data?on_conflict=id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ id: 'oddsbase', data, updated_at: data.at }) });
    if (!w.ok) throw new Error('save ' + w.status);
    return Response.json(data, { headers: CORS });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400, headers: CORS });
  }
});
