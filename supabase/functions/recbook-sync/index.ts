// Real Bros record book: weekly lineup data for the player-based records.
// For each finished week this season: every team's bench points and best starter,
// plus the points each team got from players it picked up (free agent or waiver).
// Saves league_data row 'recbook'. Run by pg_cron (see supabase/recbook-cron.sql); safe to call any time.
const LEAGUE = 151544936;
const SEASON = 2026;
const NAMES: Record<number, string> = {1:'Blake',2:'Vlaad',3:'Sam',4:'Cole',5:'Tyler',6:'Luca',7:'Ryan',8:'Jonny',9:'Andrew',10:'Evan'};
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-recbook' };
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*' };
// deno-lint-ignore no-explicit-any
type Any = any;
const get = async (q: string): Promise<Any> => {
  const r = await fetch(`${BASE}?${q}`, { headers: HDR });
  if (!r.ok) throw new Error(`ESPN ${q} -> ${r.status}`);
  return r.json();
};
const r1 = (n: number) => Math.round(n * 100) / 100;
const BENCH = 20, IR = 21;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const st = await get('view=mStatus');
    const cur: number = st.scoringPeriodId || 1;
    const last = st.isActive === false ? cur : cur - 1; // last finished week
    const weeks = Array.from({ length: Math.max(0, last) }, (_, i) => i + 1);
    const box = await Promise.all(weeks.map(w => get(`view=mBoxscore&view=mMatchupScore&scoringPeriodId=${w}`)));
    const tx = (await Promise.all(Array.from({ length: cur }, (_, i) => get(`view=mTransactions2&scoringPeriodId=${i + 1}`)))).flatMap(j => j.transactions || []);
    // when each team added each player (first add per team/player)
    const addedAt: Record<string, number> = {};
    for (const t of tx) {
      if (t.status !== 'EXECUTED' || !['FREEAGENT', 'WAIVER'].includes(t.type)) continue;
      for (const it of t.items || []) if (it.type === 'ADD') {
        const k = `${it.toTeamId}:${it.playerId}`, sp = t.scoringPeriodId || 1;
        if (addedAt[k] == null || sp < addedAt[k]) addedAt[k] = sp;
      }
    }
    const wk: Any[] = [];
    const pick: Record<string, { t: number; n: string; pts: number; g: number; at: number }> = {};
    box.forEach((b, i) => {
      const w = i + 1, row: Any = { wk: w, t: {} };
      for (const g of b.schedule || []) {
        if (g.matchupPeriodId == null) continue;
        for (const side of [g.home, g.away]) {
          const es = side?.rosterForCurrentScoringPeriod?.entries;
          if (!es) continue;
          let bench = 0, best: [string, number] = ['', -1e9];
          for (const e of es) {
            const p = e.playerPoolEntry || {}, pts = +p.appliedStatTotal || 0, name = p.player?.fullName || '';
            if (e.lineupSlotId === BENCH) bench += pts;
            else if (e.lineupSlotId !== IR) {
              if (pts > best[1]) best = [name, pts];
              const k = `${side.teamId}:${e.playerId}`;
              if (addedAt[k] != null && w >= addedAt[k]) {
                const x = pick[k] || (pick[k] = { t: side.teamId, n: name, pts: 0, g: 0, at: addedAt[k] });
                x.pts += pts; x.g++;
              }
            }
          }
          row.t[NAMES[side.teamId] || side.teamId] = [r1(bench), best[0], r1(best[1])];
        }
      }
      wk.push(row);
    });
    const adds = Object.values(pick).sort((a, b) => b.pts - a.pts).slice(0, 15).map(x => [NAMES[x.t] || x.t, x.n, r1(x.pts), x.g, x.at]);
    const data = { season: SEASON, upto: last, weeks: wk, adds };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/league_data`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify([{ id: 'recbook', data, updated_at: new Date().toISOString() }]),
    });
    if (!r.ok) throw new Error(`save -> ${r.status} ${await r.text()}`);
    return Response.json({ ok: true, upto: last, weeks: wk.length, adds: adds.length }, { headers: CORS });
  } catch (err) {
    return Response.json({ ok: false, err: String(err) }, { status: 500, headers: CORS });
  }
});
