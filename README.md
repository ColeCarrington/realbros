# Real Bros

The Real Bros fantasy league app: standings, matchups, manager pages and rivalries, odds, parlays and the bet board.

- Website: GitHub Pages (this repository)
- Data and bet board: Supabase (free plan)
- ESPN updates: GitHub Actions, every 15 minutes (`.github/workflows/espn-sync.yml`)

## Files

| Path | What it is |
|---|---|
| `index.html` | The whole app |
| `config.js` | Supabase project URL and public anon key |
| `manifest.webmanifest`, `icons/` | Home-screen app icon and name |
| `img/` | Manager headshots |
| `supabase/schema.sql` | Database setup; run once in Supabase |
| `sync/espn-sync.mjs` | Pulls ESPN and writes to Supabase |
| `.github/workflows/espn-sync.yml` | Runs the sync every 15 minutes (created on GitHub from `espn-sync-workflow.yml`) |

## One-time setup

1. **Supabase**: create a free project. In SQL Editor, run `supabase/schema.sql`. Then run the passcode line (kept out of this public repo):
   `insert into public.app_secrets(k,v) values ('passcode','YOUR_PASSCODE') on conflict (k) do update set v = excluded.v;`
2. **Supabase**: Authentication, then Sign In / Providers: turn on **Allow anonymous sign-ins**.
3. **config.js**: paste the Project URL and the `anon` `public` key from Project Settings, then API.
4. **GitHub**: create a public repository and upload everything in this folder. Then use Add file, Create new file, name it `.github/workflows/espn-sync.yml`, and paste in the contents of `espn-sync-workflow.yml`.
5. **GitHub secrets** (Settings, Secrets and variables, Actions): `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (the `service_role` key), and optionally `ESPN_S2` and `ESPN_SWID` for 2021 to 2025 history.
6. **GitHub Pages** (Settings, Pages): deploy from branch `main`, folder `/ (root)`.
7. **Actions** tab: run "ESPN sync" once by hand to fill the database.

## Admin

- Reset a claimed manager: Supabase, Table Editor, `players`, delete that row.
- Remove a bet or message: delete the row in `bets` or `chat`.
- Change the passcode: rerun the passcode line with a new value.

## Notes

- Bets only track who owes whom. No money moves through the app.
- The anon key in `config.js` is designed to be public; Row Level Security in `schema.sql` decides what visitors can do. Never put the `service_role` key in `config.js`.
