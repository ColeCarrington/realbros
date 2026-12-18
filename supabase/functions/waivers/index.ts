// Real Bros waiver wire: players not on a Real Bros roster (free agents and players on waivers),
// most-owned first, for the app's Players tab. GET /functions/v1/waivers?pos=ALL|QB|RB|WR|TE|K|DST
// GET /functions/v1/waivers?q=name searches every NFL player by name (rostered ones carry tid, their Real Bros team id).
// Returns { week, players: [{ id, n, pos, tm, inj, st, tid?, own, chg, proj, avg, tot, rk }] }. st is W (waivers), FA or T (on a team).
const LEAGUE = 151544936;
const SEASON = 2026;
const POS: Record<number, string> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const SLOT: Record<string, number[]> = { ALL: [0, 2, 4, 6, 17, 16], QB: [0], RB: [2], WR: [4], TE: [6], K: [17], DST: [16] };
const TEAMS: Record<number, string> = { 0: 'FA', 1: 'ATL', 2: 'BUF', 3: 'CHI', 4: 'CIN', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GB', 10: 'TEN', 11: 'IND', 12: 'KC', 13: 'LV', 14: 'LAR', 15: 'MIA', 16: 'MIN', 17: 'NE', 18: 'NO', 19: 'NYG', 20: 'NYJ', 21: 'PHI', 22: 'ARI', 23: 'PIT', 24: 'LAC', 25: 'SF', 26: 'SEA', 27: 'TB', 28: 'WSH', 29: 'CAR', 30: 'JAX', 33: 'BAL', 34: 'HOU' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-waivers' };
const r2 = (n: number | null | undefined) => n == null ? null : Math.round(n * 100) / 100;
// deno-lint-ignore no-explicit-any
type Any = any;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const sp = new URL(req.url).searchParams;
  const pos = (sp.get('pos') || 'ALL').toUpperCase();
  const q = (sp.get('q') || '').trim().slice(0, 40);
  const slots = SLOT[pos] || SLOT.ALL;
  try {
    const st: Any = await (await fetch(`${BASE}?view=mStatus`, { headers: HDR })).json();
    const W: number = st.scoringPeriodId || st.status?.latestScoringPeriod || 1;
    const filter: Any = { players: {
      ...(q ? { filterName: { value: q } } : { filterStatus: { value: ['FREEAGENT', 'WAIVERS'] } }),
      filterSlotIds: { value: slots },
      filterRanksForScoringPeriodIds: { value: [W] },
      limit: q ? 25 : 100,
      sortPercOwned: { sortPriority: 1, sortAsc: false },
      filterStatsForTopScoringPeriodIds: { value: 2, additionalValue: [`00${SEASON}`, `10${SEASON}`, `11${SEASON}${W}`] },
    } };
    const res = await fetch(`${BASE}?scoringPeriodId=${W}&view=kona_player_info`, { headers: { ...HDR, 'X-Fantasy-Filter': JSON.stringify(filter) } });
    if (!res.ok) throw new Error('ESPN ' + res.status);
    const j: Any = await res.json();
    const players = (j.players || []).map((e: Any) => {
      const p = e.player || {}, s: Any[] = p.stats || [];
      const season = s.find(x => x.statSourceId === 0 && x.statSplitTypeId === 0 && x.seasonId === SEASON);
      const proj = s.find(x => x.statSourceId === 1 && x.scoringPeriodId === W);
      return {
        id: p.id, n: p.fullName, pos: POS[p.defaultPositionId] || '?', tm: TEAMS[p.proTeamId] ?? '',
        inj: p.injuryStatus || 'ACTIVE', st: e.status === 'WAIVERS' ? 'W' : e.onTeamId ? 'T' : 'FA',
        ...(e.onTeamId ? { tid: e.onTeamId } : {}),
        own: r2(p.ownership?.percentOwned), chg: r2(p.ownership?.percentChange),
        proj: r2(proj?.appliedTotal), avg: r2(season?.appliedAverage), tot: r2(season?.appliedTotal),
        rk: e.ratings?.['0']?.positionalRanking || null,
      };
    });
    return Response.json({ week: W, players }, { headers: { ...CORS, 'Cache-Control': `public, max-age=${q ? 60 : 300}` } });
  } catch (e) {
    return Response.json({ error: (e as Error).message, players: [] }, { status: 502, headers: CORS });
  }
});
