// Real Bros weekly lineups: once a week is final, the best and the worst lineup built only from players
// who were started in a game that counted that week.
// Saves league_data row 'awards' ({ weeks: { [wk]: { at, best, worst, bestTot, worstTot } } }); the app shows each week in the League chat.
// Run by pg_cron every hour (see supabase/awards-cron.sql). Safe to call any time; finished weeks are kept as first posted.
const LEAGUE = 151544936;
const SEASON = 2026;
const FIRST_WEEK = 15; // first week posted
const NAMES: Record<number, string> = {1:'Blake',2:'Vlaad',3:'Sam',4:'Cole',5:'Tyler',6:'Luca',7:'Ryan',8:'Jonny',9:'Andrew',10:'Evan'};
const POS: Record<number, string> = {1:'QB',2:'RB',3:'WR',4:'TE',5:'K',16:'D/ST'};
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}`;
const HDR = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-awards' };
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*' };
// deno-lint-ignore no-explicit-any
type Any = any;
const get = async (q: string): Promise<Any> => { const r = await fetch(`${BASE}?${q}`, { headers: HDR }); if (!r.ok) throw new Error(`ESPN ${q} -> ${r.status}`); return r.json(); };
const sb = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`Supabase ${path} -> ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json().catch(() => null);
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const SLOTS: [string, string[]][] = [['QB',['QB']],['RB',['RB']],['RB',['RB']],['WR',['WR']],['WR',['WR']],['WR',['WR']],['TE',['TE']],['FLEX',['RB','WR','TE']],['D/ST',['D/ST']],['K',['K']]];
type P = { id: number; n: string; pos: string; pts: number; mgr: string; st: boolean; out: boolean; played: boolean; bye: boolean };
// fills the slots in order, best (or worst) first; FLEX takes the best (worst) RB/WR/TE left
function build(pool: P[], worst: boolean) {
  const used = new Set<number>(), out: Any[] = [];
  const order = (a: P, b: P) => worst ? (a.pts - b.pts) || (Number(b.out) - Number(a.out)) : (b.pts - a.pts) || (Number(b.st) - Number(a.st));
  for (const [slot, ok] of SLOTS) {
    const p = pool.filter(x => ok.includes(x.pos) && !used.has(x.id)).sort(order)[0];
    if (!p) continue; used.add(p.id);
    out.push([slot, p.n, p.pos, p.pts, p.mgr, p.st ? 1 : 0, p.out ? 1 : 0, p.id, p.bye ? 1 : 0]);
  }
  return out;
}
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const st = await get('view=mStatus');
    const cur: number = st.scoringPeriodId || 1;
    const row = ((await sb(`league_data?id=eq.awards&select=data`)) || [])[0];
    const data: Any = row?.data || { season: SEASON, weeks: {} };
    let changed = false;
    const pv = +(new URL(req.url).searchParams.get('preview') || 0); // ?preview=14 shows a week without saving
    for (let w = pv || FIRST_WEEK; w <= (pv || cur); w++) {
      if (data.weeks[w] && !pv) continue;
      const box = await get(`view=mMatchupScore&scoringPeriodId=${w}`);
      const games = (box.schedule || []).filter((g: Any) => g.matchupPeriodId === w);
      const final = w < cur || (games.length > 0 && games.every((g: Any) => !g.away || (g.winner && g.winner !== 'UNDECIDED')));
      if (!final || !games.length) continue;
      const playing = new Set<number>(); games.forEach((g: Any) => { if (g.away) { playing.add(g.home.teamId); playing.add(g.away.teamId); } });
      const ros = await get(`view=mRoster&scoringPeriodId=${w}`);
      const pool: P[] = [];
      for (const t of ros.teams || []) for (const e of t.roster?.entries || []) {
        const pl = e.playerPoolEntry?.player; if (!pl) continue;
        const pos = POS[pl.defaultPositionId]; if (!pos) continue;
        const s = (pl.stats || []).find((x: Any) => x.scoringPeriodId === w && x.statSourceId === 0 && x.statSplitTypeId === 1);
        const played = !!s && Object.keys(s.stats || {}).length > 0;
        pool.push({ id: pl.id, n: pl.fullName, pos, pts: r2(s?.appliedTotal ?? 0), mgr: NAMES[t.id] || String(t.id),
          st: e.lineupSlotId !== 20 && e.lineupSlotId !== 21, out: !played, played, bye: !playing.has(t.id) });
      }
      const started = pool.filter(p => p.st && !p.bye); // both lineups: only players who were started in a game that counted
      const best = build(started, false), worst = build(started, true);
      const tot = (l: Any[]) => r2(l.reduce((a, x) => a + x[3], 0));
      const wk = { at: Date.now(), best, worst, bestTot: tot(best), worstTot: tot(worst) };
      if (pv) return Response.json(wk, { headers: CORS });
      data.weeks[w] = wk;
      changed = true;
    }
    if (changed) await sb('league_data', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ id: 'awards', data, updated_at: new Date().toISOString() }]) });
    return Response.json({ ok: true, cur, weeks: Object.keys(data.weeks), changed }, { headers: CORS });
  } catch (err) {
    return Response.json({ ok: false, err: String(err) }, { status: 500, headers: CORS });
  }
});
