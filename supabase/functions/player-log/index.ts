// Real Bros game logs for players not on a Real Bros roster (waiver wire, search), for the player pop-up.
// GET /functions/v1/player-log?id=4432665  ->  { players: { [id]: { n, pos, tm, tid, bye, inj, own, st, g } } }
// Same shape as the 'logs' row the espn-sync function writes for rostered players.
const LEAGUE = 151544936;
const SEASON = 2026;
const POS: Record<number, string> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const LOG_STATS = [0,1,3,4,20,23,24,25,58,53,42,43,72,83,84,86,87,99,95,96,120];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };
const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}`;
const hdr = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-playerlog' };
const round2 = (n: number | null | undefined) => n == null ? null : Math.round(n * 100) / 100;
// deno-lint-ignore no-explicit-any
type Any = any;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const ids = (new URL(req.url).searchParams.get('id') || '').split(',').map(x => parseInt(x, 10)).filter(x => Number.isFinite(x)).slice(0, 10);
  if (!ids.length) return Response.json({ error: 'id required', players: {} }, { status: 400, headers: CORS });
  try {
    const st: Any = await (await fetch(`${base}/segments/0/leagues/${LEAGUE}?view=mStatus`, { headers: hdr })).json();
    const W: number = st.scoringPeriodId || st.status?.latestScoringPeriod || 1;
    const sch: Any = await (await fetch(`${base}?view=proTeamSchedules_wl`, { headers: hdr })).json();
    const byes: Record<number, number> = {}, abbr: Record<number, string> = {}, games: Record<number, Record<string, number[]>> = {};
    for (const t of sch.settings?.proTeams || []) {
      abbr[t.id] = t.abbrev; byes[t.id] = t.byeWeek || 0; games[t.id] = {};
      for (const [wk, gs] of Object.entries(t.proGamesByScoringPeriod || {})) {
        const g = (gs as Any)[0]; if (!g) continue;
        const home = g.homeProTeamId === t.id;
        games[t.id][wk] = [home ? g.awayProTeamId : g.homeProTeamId, home ? 1 : 0, g.date || 0];
      }
    }
    let LAST = W;
    for (const t of Object.values(games)) for (const wk of Object.keys(t)) LAST = Math.max(LAST, +wk);
    const filter = { players: { filterIds: { value: ids }, filterStatsForTopScoringPeriodIds: { value: 18, additionalValue: [`00${SEASON}`] } } };
    const res = await fetch(`${base}/segments/0/leagues/${LEAGUE}?view=kona_playercard`, { headers: { ...hdr, 'X-Fantasy-Filter': JSON.stringify(filter) } });
    if (!res.ok) throw new Error('ESPN ' + res.status);
    const pc: Any = await res.json();
    const players: Record<number, Any> = {};
    for (const e of pc.players || []) {
      const pl = e.player || {}, team = pl.proTeamId, wk: Record<number, Any> = {};
      for (const s of pl.stats || []) {
        if (s.seasonId !== SEASON || s.statSourceId !== 0 || s.statSplitTypeId !== 1 || !s.scoringPeriodId) continue;
        wk[s.scoringPeriodId] = s;
      }
      const g: Any[] = [];
      for (let w = 1; w <= LAST; w++) {
        const s = wk[w], tm = s?.proTeamId || team, gm = games[tm]?.[w];
        if (!gm) { g.push([w, null]); continue; }
        if (!s) { g.push([w, gm[0], gm[1], null]); continue; }
        g.push([w, gm[0], gm[1], round2(s.appliedTotal ?? 0), LOG_STATS.map(k => round2(s.stats?.[k] ?? 0)), Object.keys(s.stats || {}).length ? 0 : 1]); // last: 1 = inactive (ESPN sends an empty stat line)
      }
      players[pl.id] = { n: pl.fullName, pos: POS[pl.defaultPositionId] || '?', tm: abbr[team] || '', tid: team, bye: byes[team] || 0, inj: pl.injuryStatus || (pl.injured ? 'INJURED' : 'ACTIVE'), own: round2(pl.ownership?.percentOwned ?? null), st: round2(pl.ownership?.percentStarted ?? null), g };
    }
    return Response.json({ week: W, players }, { headers: { ...CORS, 'Cache-Control': 'public, max-age=120' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message, players: {} }, { status: 502, headers: CORS });
  }
});
