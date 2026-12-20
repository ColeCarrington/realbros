// Real Bros ESPN sync, as a Supabase Edge Function.
// Pulls this season from ESPN and writes it to league_data (rows 'espn' and 'h2h').
// Called by pg_cron (see supabase/cron.sql): every 20 seconds while an NFL game is on, every minute on game days, every 15 minutes otherwise, and by the app's Refresh button.
//
// Setup: Supabase dashboard -> Edge Functions -> Deploy a new function -> Via editor.
// Name it espn-sync, paste this whole file, deploy. Then in the function's Details,
// turn OFF "Verify JWT with legacy secret" so the timer and the app can call it.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

const LEAGUE = 151544936;
const SEASON = 2026;
const NAMES: Record<number, string> = {1:'Blake',2:'Vlaad',3:'Sam',4:'Cole',5:'Tyler',6:'Luca',7:'Ryan',8:'Jonny',9:'Andrew',10:'Evan'};
const POS: Record<number, string> = {1:'QB',2:'RB',3:'WR',4:'TE',5:'K',16:'D/ST'};
const MIN_GAP_MS = 15_000; // ignore calls within 15 seconds of the last sync (the timer runs every 20 seconds during games)

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

// deno-lint-ignore no-explicit-any
type Any = any;

async function espn(query: string): Promise<Any> {
  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE}?${query}`;
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-sync' } });
  if (!res.ok) throw new Error(`ESPN ${query} -> HTTP ${res.status}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error('ESPN returned non-JSON'); }
}

async function sb(path: string, init: RequestInit = {}): Promise<Any> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Supabase ${path} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}
const getRow = async (id: string) => ((await sb(`league_data?id=eq.${id}&select=data,updated_at`)) || [])[0] ?? null;
const lastPut: Record<string, string> = {};
// Writes a row. Rows other than 'espn' are skipped when nothing changed, so the app doesn't re-download them.
const putRow = async (id: string, data: unknown) => {
  const j = JSON.stringify(data);
  if (id !== 'espn' && lastPut[id] === j) return null;
  const r = await sb('league_data', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify([{ id, data, updated_at: new Date().toISOString() }]),
  });
  lastPut[id] = j;
  return r;
};

const pts = (s: Any) => s ? (s.totalPointsLive ?? s.totalPoints ?? 0) : 0;
const round2 = (n: number | null | undefined) => n == null ? null : Math.round(n * 100) / 100;
function torontoISO() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'longOffset' }).formatToParts(new Date()).map(p => [p.type, p.value]));
  const off = String(parts.timeZoneName || 'GMT-05:00').replace('GMT', '') || '-05:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}:${parts.second}${off}`;
}

// Game logs for every rostered player: this season's stats week by week, in the league's scoring.
const LOG_STATS = [0,1,3,4,20,23,24,25,58,53,42,43,72,83,84,86,87,99,95,96,120];
async function gameLogs(ids: number[], W: number): Promise<Any> {
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}`;
  const hdr = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-sync' };
  const sch = await (await fetch(`${base}?view=proTeamSchedules_wl`, { headers: hdr })).json();
  const byes: Record<number, number> = {};
  const abbr: Record<number, string> = {}, games: Record<number, Record<string, number[]>> = {};
  for (const t of (sch as Any).settings?.proTeams || []) {
    abbr[t.id] = t.abbrev;
    byes[t.id] = t.byeWeek || 0;
    games[t.id] = {};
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
  if (!res.ok) throw new Error(`ESPN playercard -> HTTP ${res.status}`);
  const pc = await res.json();
  const players: Record<number, Any> = {};
  for (const e of (pc as Any).players || []) {
    const pl = e.player || {};
    const team = pl.proTeamId;
    const wk: Record<number, Any> = {};
    for (const s of (pl as Any).stats || []) {
      if (s.seasonId !== SEASON || s.statSourceId !== 0 || s.statSplitTypeId !== 1 || !s.scoringPeriodId) continue;
      wk[s.scoringPeriodId] = s;
    }
    const g: Any[] = [];
    for (let w = 1; w <= LAST; w++) {
      const s = wk[w];
      const tm = s?.proTeamId || team;
      const gm = games[tm]?.[w];
      if (!gm) { g.push([w, null]); continue; }                    // bye
      if (!s) { g.push([w, gm[0], gm[1], null]); continue; }       // no stats (did not play, or not yet)
      g.push([w, gm[0], gm[1], round2(s.appliedTotal ?? 0), LOG_STATS.map(k => round2(s.stats?.[k] ?? 0)), Object.keys(s.stats || {}).length ? 0 : 1]); // last: 1 = inactive (ESPN sends an empty stat line)
    }
    players[pl.id] = { n: pl.fullName, pos: POS[pl.defaultPositionId] || '?', tm: abbr[team] || '', tid: team, bye: byes[team] || 0, inj: pl.injuryStatus || (pl.injured ? 'INJURED' : 'ACTIVE'), own: round2(pl.ownership?.percentOwned ?? null), st: round2(pl.ownership?.percentStarted ?? null), g };
  }
  const cur: Record<number, number[]> = {};
  for (const [tid, gs] of Object.entries(games)) if (gs[W]) cur[+tid] = gs[W];
  // Teams with the ball right now (backup for the app, which also checks ESPN itself every 20 seconds during games).
  const poss: number[] = [];
  const rem: Record<number, number> = {};
  const gs: Record<number, [number, number, string]> = {}; // team score, opponent score, game clock ('2:56 2nd', 'Halftime', 'Final') // share of each team's game left (1 = not started, 0 = final), for live projections
  try {
    const sb2 = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard', { headers: hdr })).json();
    for (const e of (sb2 as Any).events || []) {
      const c = e.competitions?.[0];
      const st = c?.status?.type?.state;
      if (st === 'in' && c?.situation?.possession) poss.push(+c.situation.possession);
      let r: number | null = null;
      if (st === 'post') r = 0;
      else if (st === 'in') { const q = +c.status.period || 1; r = q > 4 ? 0 : Math.max(0, Math.min(1, ((4 - q) * 900 + (+c.status.clock || 0)) / 3600)); }
      if (r != null) for (const t of c.competitors || []) rem[+t.id] = Math.round(r * 1000) / 1000;
      if (st && st !== 'pre') {
        const cs: Any[] = c.competitors || [];
        const det = st === 'post' ? 'Final' : String(c.status?.type?.shortDetail || '').replace(' - ', ' ');
        for (const t of cs) { const o = cs.find(x => x !== t); if (o) gs[+t.id] = [+t.score || 0, +o.score || 0, det]; }
      }
    }
  } catch (_) { /* scoreboard optional */ }
  return { season: SEASON, through: W, stats: LOG_STATS, teams: abbr, cur, players, poss, rem, gs };
}

async function sync() {
  const lg = await espn('view=mTeam&view=mSettings&view=mMatchupScore&view=mStatus');
  const regWeeks = lg.settings?.scheduleSettings?.matchupPeriodCount || 14;
  const W = lg.status?.currentMatchupPeriod || lg.scoringPeriodId;
  const teams = lg.teams.map((t: Any) => ({
    id: t.id, n: NAMES[t.id] || `Team ${t.id}`,
    t: t.name || `${t.location || ''} ${t.nickname || ''}`.trim(),
    w: t.record?.overall?.wins ?? 0, l: t.record?.overall?.losses ?? 0,
    seed: t.playoffSeed ?? t.rankCalculatedFinal ?? 0,
  }));

  const sched: Any[] = lg.schedule || [];
  const winnerId = (m: Any) => m.winner === 'HOME' ? m.home?.teamId : m.winner === 'AWAY' ? m.away?.teamId : null;
  const games = sched.filter(m => m.matchupPeriodId > regWeeks && m.matchupPeriodId <= W).map(m => ({
    id: m.id, wk: m.matchupPeriodId, tier: m.playoffTierType === 'WINNERS_BRACKET' ? 'W' : 'C',
    h: m.home?.teamId ?? null, a: m.away?.teamId ?? null,
    hp: round2(m.home?.totalProjectedPointsLive ?? null), ap: round2(m.away?.totalProjectedPointsLive ?? null),
    hs: round2(pts(m.home)), as: round2(pts(m.away)), win: winnerId(m),
  })).filter(g => g.h != null);

  const seedId = (s: number) => teams.find((t: Any) => t.seed === s)?.id;
  const wg = (wk: number, id: number) => games.find(g => g.tier === 'W' && g.wk === wk && g.a && (g.h === id || g.a === id));
  const b: Record<string, number | null> = { r1a: null, r1b: null, s1: null, s2: null, f: null };
  b.r1a = wg(regWeeks + 1, seedId(3))?.win ?? null;
  b.r1b = wg(regWeeks + 1, seedId(4))?.win ?? null;
  b.s1 = wg(regWeeks + 2, seedId(1))?.win ?? null;
  b.s2 = wg(regWeeks + 2, seedId(2))?.win ?? null;
  if (b.s1 && b.s2) b.f = wg(regWeeks + 3, b.s1)?.win ?? null;

  const rosters: Record<number, unknown[]> = {};
  const rs = await espn(`view=mRoster&scoringPeriodId=${W}`);
  for (const t of rs.teams) {
    rosters[t.id] = (t.roster?.entries || []).map((e: Any) => {
      const pl = e.playerPoolEntry?.player || {};
      const pr = (pl.stats || []).find((s: Any) => s.scoringPeriodId === W && s.statSourceId === 1 && s.statSplitTypeId === 1);
      return [pl.fullName || 'Unknown', POS[pl.defaultPositionId] || '?', e.lineupSlotId, pr ? round2(pr.appliedTotal) : null, e.playerPoolEntry?.ratings?.['0']?.positionalRanking || null, pl.id || e.playerId];
    });
  }

  await putRow('espn', { updated: torontoISO(), leagueId: LEAGUE, week: W, regWeeks, teams, games, bracket: b, rosters });
  try {
    const ids = Object.values(rosters).flat().map((p: Any) => p[5]).filter(Boolean);
    await putRow('logs', await gameLogs(ids, W));
  } catch (e) { console.warn('Game logs skipped:', (e as Error).message); }

  // Head-to-head: keep past seasons already stored, replace this season's games.
  const h2h = sched.filter(m => m.away && m.winner && m.winner !== 'UNDECIDED' && (m.matchupPeriodId <= regWeeks || m.playoffTierType === 'WINNERS_BRACKET'))
    .map(m => [SEASON, m.matchupPeriodId, NAMES[m.home.teamId], round2(pts(m.home)), NAMES[m.away.teamId], round2(pts(m.away)), m.matchupPeriodId > regWeeks ? 1 : 0]);
  const old: Any[] = (await getRow('h2h'))?.data || [];
  const rows = old.filter(r => r[0] !== SEASON).concat(h2h).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  await putRow('h2h', rows);

  return { week: W, teams: teams.length, games: games.length, rosters: Object.keys(rosters).length };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  try {
    const last = await getRow('espn');
    const age = last?.updated_at ? Date.now() - Date.parse(last.updated_at) : Infinity;
    if (age < MIN_GAP_MS) return json({ ok: true, skipped: true, ageSeconds: Math.round(age / 1000) });
    const r = await sync();
    // game alerts: the notify function compares with last time and pushes touchdowns, lead changes and finals
    let alerts: unknown = null;
    try { alerts = await (await fetch(`${SUPABASE_URL}/functions/v1/notify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) })).json(); } catch (e) { alerts = { error: String(e) }; }
    return json({ ok: true, ...r, alerts });
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});

