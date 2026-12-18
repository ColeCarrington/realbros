// Real Bros past-week lineups for the Team tab's week picker.
// GET /functions/v1/week-lineup?wk=N&team=T
// Returns { wk, me: {id, s, r}, opp: {id, s, r} | null } where r rows are [name, pos, slotId, points, rank, playerId, projection].
const LEAGUE = 151544936;
const SEASON = 2026;
const POS: Record<number, string> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-week' };
const r2 = (n: number | null | undefined) => n == null ? null : Math.round(n * 100) / 100;
// deno-lint-ignore no-explicit-any
type Any = any;

function side(t: Any, wk: number) {
  if (!t) return null;
  const entries: Any[] = t.rosterForCurrentScoringPeriod?.entries || t.rosterForMatchupPeriod?.entries || [];
  const r = entries.map((e: Any) => {
    const pe = e.playerPoolEntry || {}, pl = pe.player || {}, st: Any[] = pl.stats || [];
    const act = st.find(s => s.scoringPeriodId === wk && s.statSourceId === 0);
    const proj = st.find(s => s.scoringPeriodId === wk && s.statSourceId === 1);
    return [pl.fullName || 'Unknown', POS[pl.defaultPositionId] || '?', e.lineupSlotId, r2(pe.appliedStatTotal ?? act?.appliedTotal ?? null), pe.ratings?.['0']?.positionalRanking || null, pl.id || e.playerId, r2(proj?.appliedTotal)];
  });
  return { id: t.teamId, s: r2(t.totalPointsLive ?? t.totalPoints ?? 0), r };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const sp = new URL(req.url).searchParams;
  const wk = Math.max(1, Math.min(18, parseInt(sp.get('wk') || '1', 10) || 1));
  const team = parseInt(sp.get('team') || '0', 10);
  try {
    const res = await fetch(`${BASE}?view=mMatchupScore&view=mBoxscore&scoringPeriodId=${wk}`, { headers: HDR });
    if (!res.ok) throw new Error('ESPN ' + res.status);
    const j: Any = await res.json();
    const m = (j.schedule || []).find((x: Any) => x.matchupPeriodId === wk && (x.home?.teamId === team || x.away?.teamId === team));
    if (!m) return Response.json({ wk, me: null, opp: null }, { headers: CORS });
    const home = m.home?.teamId === team;
    const me = side(home ? m.home : m.away, wk), opp = side(home ? m.away : m.home, wk);
    const done = (j.status?.currentMatchupPeriod || wk + 1) > wk;
    return Response.json({ wk, me, opp }, { headers: { ...CORS, 'Cache-Control': `public, max-age=${done ? 86400 : 60}` } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502, headers: CORS });
  }
});
