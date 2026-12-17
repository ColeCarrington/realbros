// Pulls the Real Bros league from ESPN and writes it to Supabase.
// Runs in GitHub Actions (see .github/workflows/espn-sync.yml). Node 20+.
//
// Secrets (GitHub -> Settings -> Secrets and variables -> Actions):
//   SUPABASE_URL          your project URL
//   SUPABASE_SERVICE_KEY  the service_role key (keep it secret)
//   ESPN_S2, ESPN_SWID    optional ESPN login cookies; needed only for 2021-2025 history

const LEAGUE = 151544936;
const SEASON = 2026;
const PAST = [2021, 2022, 2023, 2024, 2025];
// Current team id -> manager first name (what the app shows).
const NAMES = {1:'Blake',2:'Vlaad',3:'Sam',4:'Cole',5:'Tyler',6:'Luca',7:'Ryan',8:'Jonny',9:'Andrew',10:'Evan'};
const POS = {1:'QB',2:'RB',3:'WR',4:'TE',5:'K',16:'D/ST'};

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, ESPN_S2, ESPN_SWID } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_KEY'); process.exit(1); }

const base = y => `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${y}/segments/0/leagues/${LEAGUE}`;
const cookie = ESPN_S2 && ESPN_SWID ? `espn_s2=${ESPN_S2}; SWID=${ESPN_SWID}` : '';

async function espn(y, query, auth = false) {
  const headers = { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-sync' };
  if (auth && cookie) headers.Cookie = cookie;
  const res = await fetch(`${base(y)}?${query}`, { headers });
  if (!res.ok) throw new Error(`ESPN ${y} ${query} -> HTTP ${res.status}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error(`ESPN ${y} returned non-JSON (login page?)`); }
}

async function sb(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
  if (!res.ok) throw new Error(`Supabase ${path} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}
const getRow = async id => ((await sb(`league_data?id=eq.${id}&select=data`)) || [])[0]?.data ?? null;
const putRow = (id, data) => sb('league_data', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ id, data, updated_at: new Date().toISOString() }]) });

const pts = side => side ? (side.totalPointsLive ?? side.totalPoints ?? 0) : 0;
const round2 = n => n == null ? null : Math.round(n * 100) / 100;
const torontoISO = () => {
  const d = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'longOffset' }).formatToParts(d).map(p => [p.type, p.value]));
  const off = (parts.timeZoneName || 'GMT-05:00').replace('GMT', '') || '-05:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}:${parts.second}${off}`;
};

// Game logs for every rostered player: this season's stats week by week, in the league's scoring.
const LOG_STATS = [0,1,3,4,20,23,24,25,58,53,42,43,72,83,84,86,87,99,95,96,120];
async function gameLogs(ids, W) {
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}`;
  const hdr = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-sync' };
  const sch = await (await fetch(`${base}?view=proTeamSchedules_wl`, { headers: hdr })).json();
  const byes = {};
  const abbr = {}, games = {};
  for (const t of sch.settings?.proTeams || []) {
    abbr[t.id] = t.abbrev;
    byes[t.id] = t.byeWeek || 0;
    games[t.id] = {};
    for (const [wk, gs] of Object.entries(t.proGamesByScoringPeriod || {})) {
      const g = gs[0]; if (!g) continue;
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
  const players = {};
  for (const e of pc.players || []) {
    const pl = e.player || {};
    const team = pl.proTeamId;
    const wk = {};
    for (const s of pl.stats || []) {
      if (s.seasonId !== SEASON || s.statSourceId !== 0 || s.statSplitTypeId !== 1 || !s.scoringPeriodId) continue;
      wk[s.scoringPeriodId] = s;
    }
    const g = [];
    for (let w = 1; w <= LAST; w++) {
      const s = wk[w];
      const tm = s?.proTeamId || team;
      const gm = games[tm]?.[w];
      if (!gm) { g.push([w, null]); continue; }                    // bye
      if (!s) { g.push([w, gm[0], gm[1], null]); continue; }       // no stats (did not play, or not yet)
      g.push([w, gm[0], gm[1], round2(s.appliedTotal ?? 0), LOG_STATS.map(k => round2(s.stats?.[k] ?? 0))]);
    }
    players[pl.id] = { n: pl.fullName, pos: POS[pl.defaultPositionId] || '?', tm: abbr[team] || '', tid: team, bye: byes[team] || 0, inj: pl.injuryStatus || (pl.injured ? 'INJURED' : 'ACTIVE'), own: round2(pl.ownership?.percentOwned ?? null), st: round2(pl.ownership?.percentStarted ?? null), g };
  }
  const cur = {};
  for (const [tid, gs] of Object.entries(games)) if (gs[W]) cur[+tid] = gs[W];
  return { season: SEASON, through: W, stats: LOG_STATS, teams: abbr, cur, players };
}

async function current() {
  const lg = await espn(SEASON, 'view=mTeam&view=mSettings&view=mMatchupScore&view=mStatus');
  const regWeeks = lg.settings?.scheduleSettings?.matchupPeriodCount || 14;
  const W = lg.status?.currentMatchupPeriod || lg.scoringPeriodId;
  const teams = lg.teams.map(t => ({
    id: t.id,
    n: NAMES[t.id] || `Team ${t.id}`,
    t: t.name || `${t.location || ''} ${t.nickname || ''}`.trim(),
    w: t.record?.overall?.wins ?? 0,
    l: t.record?.overall?.losses ?? 0,
    seed: t.playoffSeed ?? t.rankCalculatedFinal ?? 0
  }));
  // member id -> manager name, used to label past seasons
  const memberName = {};
  lg.teams.forEach(t => (t.owners || []).forEach(o => { if (NAMES[t.id]) memberName[o] = NAMES[t.id]; }));

  const sched = lg.schedule || [];
  const winnerId = m => m.winner === 'HOME' ? m.home?.teamId : m.winner === 'AWAY' ? m.away?.teamId : null;
  const games = sched.filter(m => m.matchupPeriodId > regWeeks && m.matchupPeriodId <= W).map(m => ({
    id: m.id, wk: m.matchupPeriodId,
    tier: m.playoffTierType === 'WINNERS_BRACKET' ? 'W' : 'C',
    h: m.home?.teamId ?? null, a: m.away?.teamId ?? null,
    hp: round2(m.home?.totalProjectedPointsLive ?? null), ap: round2(m.away?.totalProjectedPointsLive ?? null),
    hs: round2(pts(m.home)), as: round2(pts(m.away)),
    win: winnerId(m)
  })).filter(g => g.h != null);

  // Bracket from results
  const seedId = s => teams.find(t => t.seed === s)?.id;
  const wg = (wk, id) => games.find(g => g.tier === 'W' && g.wk === wk && g.a && (g.h === id || g.a === id));
  const b = { r1a: null, r1b: null, s1: null, s2: null, f: null };
  b.r1a = wg(regWeeks + 1, seedId(3))?.win ?? null;
  b.r1b = wg(regWeeks + 1, seedId(4))?.win ?? null;
  b.s1 = wg(regWeeks + 2, seedId(1))?.win ?? null;
  b.s2 = wg(regWeeks + 2, seedId(2))?.win ?? null;
  if (b.s1 && b.s2) b.f = wg(regWeeks + 3, b.s1)?.win ?? null;

  // Rosters with this week's projections
  const rosters = {};
  try {
    const rs = await espn(SEASON, `view=mRoster&scoringPeriodId=${W}`);
    for (const t of rs.teams) {
      rosters[t.id] = (t.roster?.entries || []).map(e => {
        const pl = e.playerPoolEntry?.player || {};
        const pr = (pl.stats || []).find(s => s.scoringPeriodId === W && s.statSourceId === 1 && s.statSplitTypeId === 1);
        return [pl.fullName || 'Unknown', POS[pl.defaultPositionId] || '?', e.lineupSlotId, pr ? round2(pr.appliedTotal) : null, e.playerPoolEntry?.ratings?.['0']?.positionalRanking || null, pl.id || e.playerId];
      });
    }
  } catch (e) { console.warn('Rosters skipped:', e.message); }

  // Regular-season + playoff games this season for head-to-head
  const h2h = sched.filter(m => m.away && m.winner && m.winner !== 'UNDECIDED' && (m.matchupPeriodId <= regWeeks || m.playoffTierType === 'WINNERS_BRACKET'))
    .map(m => [SEASON, m.matchupPeriodId, NAMES[m.home.teamId], round2(pts(m.home)), NAMES[m.away.teamId], round2(pts(m.away)), m.matchupPeriodId > regWeeks ? 1 : 0]);

  return { espn: { updated: torontoISO(), leagueId: LEAGUE, week: W, regWeeks, teams, games, bracket: b, rosters }, h2h, memberName };
}

async function espnHistory(y, query) {
  const headers = { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 realbros-sync', Cookie: cookie };
  const res = await fetch(`https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${LEAGUE}?seasonId=${y}&${query}`, { headers });
  if (!res.ok) throw new Error(`ESPN history ${y} -> HTTP ${res.status}`);
  const j = JSON.parse(await res.text());
  return Array.isArray(j) ? j[0] : j;
}

async function past(y, memberName) {
  const q = 'view=mTeam&view=mSettings&view=mMatchupScore';
  let lg;
  try { lg = await espn(y, q, true); }
  catch (e1) {
    console.warn(`${y} season endpoint failed (${e1.message}); trying league history endpoint`);
    lg = await espnHistory(y, q);
  }
  if (!lg || !Array.isArray(lg.schedule)) throw new Error(`no schedule returned for ${y}`);
  const regWeeks = lg.settings?.scheduleSettings?.matchupPeriodCount || 14;
  const byTeam = {};
  lg.teams.forEach(t => {
    const owner = (t.owners || []).map(o => memberName[o]).find(Boolean);
    byTeam[t.id] = owner || NAMES[t.id] || null;
  });
  return (lg.schedule || [])
    .filter(m => m.away && m.winner && m.winner !== 'UNDECIDED' && (m.matchupPeriodId <= regWeeks || m.playoffTierType === 'WINNERS_BRACKET'))
    .map(m => [y, m.matchupPeriodId, byTeam[m.home.teamId], round2(pts(m.home)), byTeam[m.away.teamId], round2(pts(m.away)), m.matchupPeriodId > regWeeks ? 1 : 0])
    .filter(r => r[2] && r[4]);
}

const cur = await current();
await putRow('espn', cur.espn);
console.log(`Week ${cur.espn.week}: ${cur.espn.teams.length} teams, ${cur.espn.games.length} playoff games, ${Object.keys(cur.espn.rosters).length} rosters`);

try {
  const ids = Object.values(cur.espn.rosters).flat().map(p => p[5]).filter(Boolean);
  const logs = await gameLogs(ids, cur.espn.week);
  await putRow('logs', logs);
  console.log(`Game logs: ${Object.keys(logs.players).length} players`);
} catch (e) { console.warn('Game logs skipped:', e.message); }

// Head-to-head: keep any past seasons already stored; refresh them only if cookies are set.
const old = (await getRow('h2h')) || [];
let rows = old.filter(r => r[0] !== SEASON);
if (cookie) {
  for (const y of PAST) {
    try {
      const r = await past(y, cur.memberName);
      if (r.length) { rows = rows.filter(x => x[0] !== y).concat(r); console.log(`${y}: ${r.length} games`); }
    } catch (e) { console.warn(`${y} skipped:`, e.message); }
  }
} else if (!rows.length) {
  console.log('No ESPN_S2/ESPN_SWID secrets: past seasons not loaded (2026 only).');
}
rows = rows.concat(cur.h2h).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
await putRow('h2h', rows);
console.log(`Head-to-head rows: ${rows.length}`);
