# Health

The Health module of Hearthlog: features `bmi, calories, activities` (see `hearthlog.module.json`). It is installed by listing it in a site's `modules.lock.json` (`hearthlog lock`) and `package.json`.

## Status

It installs against `@hearthlog/sdk` >=0.1.0 <0.2.0.

```bash
pnpm install
pnpm test   # generates a site that enables this module, installs it, builds it, then runs the unit tests
```

Release: set `version` in `package.json`, commit, and push the tag `v<version>`; the release workflow publishes with provenance after approval.

## Pages

- **Log** (`/health`): every day newest first, with food, weigh-ins and the days nothing was logged in one list. One line logs all of it: `2 rohlíky, 150 g kuře`, `650 canteen`, `about 2200`, `82,1 kg`, `yesterday dinner svíčková`. Foods logged within 45 minutes of each other read as one sitting.
- **Weight** (`/bmi`): the weight line with the stretches food was logged in shaded behind it, and every weigh-in.
- **Foods** (`/calories/foods`): the library, most eaten first, with one food open beside it.
- **Activity** (`/activities`): steps and workouts, for sites with that feature.

`/calories`, `/health/trends` and `/bmi/goal` lead to the Log; the goal and its pace open from the figure in the header.

A rough day is an ordinary `calorie_entry` with the portion label `estimate` and no food item. Listing a food later takes its energy out of that entry.

## Food catalog

Nutrition search and barcode lookup use the kal food catalog Worker. Name it in the site's settings:

```json
"moduleSettings": { "org.stor.health": { "catalogWorker": "kal-api" } }
```

The site binds that Worker as `KAL` and Health serves it at `/api/food-catalog`, behind the site's Cloudflare Access login, so the catalog Worker needs no public hostname. Without the setting the route answers 503 and catalog search is off. For local development, point `VITE_KAL_API_BASE_URL` at `wrangler dev` (`http://localhost:8787`).
