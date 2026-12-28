# Bike route planner (working title)

Turns a plain-English request, such as "2 hours, mostly flat, quiet roads, coffee halfway", into real, rideable bike loops.

**Status: milestone 1 of 5.** Only the loop generator exists. There is no app yet, and nothing here calls Claude.

## See the loops

You need Node 22.12 or later, 24, or 26 or later. The test runner doesn't support 23 or 25. With [nvm](https://github.com/nvm-sh/nvm), `nvm use` picks the right version.

```bash
nvm use
npm install
npm run loops
open review/out/index.html
```

This makes loops for five varied places (Bath, Utrecht, Girona, Boulder and Galway) and builds one page for judging them. The first run takes a few minutes, because it makes one call at a time to a shared public server. Answers are saved in `.cache/`, so later runs are quick.

| Command | What it does |
|---|---|
| `npm run loops -- --places=bath,galway` | Only some places |
| `npm run loops -- --engine=ors` | Only one routing engine (`brouter` or `ors`) |
| `npm run loops -- --offline` | Saved answers only, for retuning the scoring |
| `npm test` | Unit tests |
| `npm run typecheck` | Strict type check |

To include openrouteservice, copy `.env.example` to `.env.local` and add a key. Without one it is skipped.

## How a loop is made

1. **Place a ring.** Three points on a circle through the start, in three directions.
2. **Route through it.** The routing engine joins the points by road.
3. **Cut dead ends.** Any there-and-back to reach a point is removed. This needs no extra call.
4. **Use what was learned.** Three more calls fix a promising loop's length, narrow detours or footpaths, or try a direction between the ones that worked best.
5. **Judge.** Loops are rejected for being the wrong length, retracing themselves, or using main roads, ferries, long walks or the wrong surface. The rest get a score out of 100.
6. **Pick.** The best two or three that mostly use different roads. If nothing passes, the closest match is offered and labelled as falling short.

Each request is limited to six routing calls.

## Known limits

- **openrouteservice has not been tested with a real call.** Its adapter follows the documentation only.
- **"Quiet" is an estimate** from the type of road and, with BRouter, a modelled traffic class. It is never measured traffic.
- **BRouter's public server isn't a production backend.** It is a shared service. When it is full it kills the request that has run longest, so slow searches fail most often.
- **BRouter's road-bike settings treat gravel cycle paths like paved ones.** Steering harder away from traffic puts road bikes on gravel. Fixing that needs a custom profile on our own server.

## Data and credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- Routing by [BRouter](https://brouter.de/) and, once set up, © [openrouteservice](https://openrouteservice.org/) by HeiGIT
- Map tiles by [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/)
