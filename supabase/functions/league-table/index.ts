// Real Bros standings details for the League tab's full table: waiver order, streak, games back and playoff odds from ESPN.
// GET /functions/v1/league-table -> { week, teams: [{ id, wr, stk, gb, pf, pa, w, l, seed, po, clinch, trd, acq }] }
const LEAGUE = 151544936;
const SEASON = 2026;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-table' };
const r2 = (n: number | null | undefined) => n == null ? null : Math.round(n * 100) / 100;
// deno-lint-ignore no-explicit-any
type Any = any;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const res = await fetch(`${BASE}?view=mTeam&view=mStatus&view=mSettings`, { headers: HDR });
    if (!res.ok) throw new Error('ESPN ' + res.status);
    const j: Any = await res.json();
    const teams = (j.teams || []).map((t: Any) => {
      const o = t.record?.overall || {};
      const sim = t.currentSimulationResults || {};
      return {
        id: t.id, wr: t.waiverRank ?? null,
        stk: o.streakLength ? (o.streakType === 'WIN' ? 'W' : o.streakType === 'LOSS' ? 'L' : 'T') + o.streakLength : null,
        gb: o.gamesBack ?? null, pf: r2(o.pointsFor), pa: r2(o.pointsAgainst), w: o.wins ?? 0, l: o.losses ?? 0, tie: o.ties ?? 0,
        seed: t.playoffSeed ?? null, po: sim.playoffPct != null ? r2(sim.playoffPct * (sim.playoffPct <= 1 ? 100 : 1)) : null,
        clinch: t.playoffClinchType || null,
        trd: t.transactionCounter?.trades ?? null, acq: t.transactionCounter?.acquisitions ?? null,
      };
    });
    return Response.json({ week: j.status?.currentMatchupPeriod ?? null, regWeeks: j.settings?.scheduleSettings?.matchupPeriodCount ?? null, teams }, { headers: { ...CORS, 'Cache-Control': 'public, max-age=120' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message, teams: [] }, { status: 502, headers: CORS });
  }
});
