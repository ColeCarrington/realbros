// Real Bros player news: ESPN fantasy news (Rotowire notes and ESPN stories) for one player.
// The app calls GET /functions/v1/player-news?id=<ESPN player id>. Returns { items: [{ h, s, t, src, url }] }.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*' };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^\d{1,10}$/.test(id)) return Response.json({ error: 'bad id' }, { status: 400, headers: CORS });
  try {
    const r = await fetch(`https://site.api.espn.com/apis/fantasy/v2/games/ffl/news/players?limit=12&playerId=${id}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error('ESPN ' + r.status);
    // deno-lint-ignore no-explicit-any
    const j: any = await r.json();
    // deno-lint-ignore no-explicit-any
    const items = (j.feed || []).map((n: any) => ({
      h: n.headline || '',
      s: n.type === 'Rotowire' ? (n.story || '') : (n.description || ''),
      t: n.published || n.lastModified || null,
      src: n.type === 'Rotowire' ? 'Rotowire' : 'ESPN',
      url: n.links?.web?.href || n.links?.mobile?.href || null,
    })).filter((n: { h: string }) => n.h);
    return Response.json({ items }, { headers: { ...CORS, 'Cache-Control': 'public, max-age=120' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message, items: [] }, { status: 502, headers: CORS });
  }
});
