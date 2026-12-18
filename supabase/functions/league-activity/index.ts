// Real Bros league activity: pickups, drops, waiver claims and trades from ESPN for the Feed's League tab.
// GET /functions/v1/league-activity  ->  { items: [{ id, t, kind, team, add, drop, trade }], players: { id: [name, pos, team] } }
// kind: 'FA' (free agent), 'W' (waiver claim), 'T' (trade). add/drop: player ids. trade: [{ p, from, to }].
const LEAGUE = 151544936;
const SEASON = 2026;
const WEEKS_BACK = 3; // current scoring period plus the two before it
const POS: Record<number, string> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const TEAMS: Record<number, string> = { 0: 'FA', 1: 'ATL', 2: 'BUF', 3: 'CHI', 4: 'CIN', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GB', 10: 'TEN', 11: 'IND', 12: 'KC', 13: 'LV', 14: 'LAR', 15: 'MIA', 16: 'MIN', 17: 'NE', 18: 'NO', 19: 'NYG', 20: 'NYJ', 21: 'PHI', 22: 'ARI', 23: 'PIT', 24: 'LAC', 25: 'SF', 26: 'SEA', 27: 'TB', 28: 'WSH', 29: 'CAR', 30: 'JAX', 33: 'BAL', 34: 'HOU' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-activity' };
// deno-lint-ignore no-explicit-any
type Any = any;
const get = async (q: string, filter?: unknown): Promise<Any> => {
  const r = await fetch(`${BASE}?${q}`, { headers: filter ? { ...HDR, 'X-Fantasy-Filter': JSON.stringify(filter) } : HDR });
  if (!r.ok) throw new Error(`ESPN ${q} -> ${r.status}`);
  return r.json();
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const st = await get('view=mStatus');
    const W: number = st.scoringPeriodId || 1;
    const weeks = Array.from({ length: WEEKS_BACK }, (_, i) => W - i).filter(w => w >= 1);
    const all: Any[] = (await Promise.all(weeks.map(w => get(`view=mTransactions2&scoringPeriodId=${w}`)))).flatMap(j => j.transactions || []);
    const seen = new Set<string>();
    const items = all
      .filter(t => t.status === 'EXECUTED' && ['FREEAGENT', 'WAIVER', 'TRADE_ACCEPT', 'TRADE_UPHOLD'].includes(t.type))
      .filter(t => !seen.has(t.id) && seen.add(t.id))
      .map(t => {
        const it: Any[] = t.items || [];
        const trade = it.filter(x => x.type === 'TRADE').map(x => ({ p: x.playerId, from: x.fromTeamId, to: x.toTeamId }));
        return {
          id: t.id, t: t.processDate || t.proposedDate, team: t.teamId,
          kind: trade.length ? 'T' : t.type === 'WAIVER' ? 'W' : 'FA',
          add: it.filter(x => x.type === 'ADD').map(x => x.playerId),
          drop: it.filter(x => x.type === 'DROP').map(x => x.playerId),
          trade,
        };
      })
      .filter(x => x.add.length || x.drop.length || x.trade.length)
      .sort((a, b) => b.t - a.t);
    const ids = [...new Set(items.flatMap(x => [...x.add, ...x.drop, ...x.trade.map((y: Any) => y.p)]))];
    const players: Record<number, [string, string, string]> = {};
    if (ids.length) {
      const pj = await get('view=kona_playercard', { players: { filterIds: { value: ids }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [`00${SEASON}`] } } });
      for (const e of pj.players || []) { const p = e.player || {}; players[p.id] = [p.fullName, POS[p.defaultPositionId] || '', TEAMS[p.proTeamId] ?? '']; }
    }
    return Response.json({ week: W, items, players }, { headers: { ...CORS, 'Cache-Control': 'public, max-age=60' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message, items: [], players: {} }, { status: 502, headers: CORS });
  }
});
