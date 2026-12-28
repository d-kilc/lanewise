# Lanewise

Turns a plain-English request, such as "2 hours, mostly flat, quiet roads, coffee halfway", into real, rideable bike loops.

**Status: milestone 2 of 5.** The loop generator, place search and usage limits exist and are tested. The app is only a placeholder page so far, and nothing here calls Claude yet.

## See the loops

You need Node 22.12 or later, 24, or 26 or later. The test runner doesn't support 23 or 25. With [nvm](https://github.com/nvm-sh/nvm), `nvm use` picks the right version.

```bash
nvm use
npm install
npm run loops
open review/out/index.html
```

This makes loops for five varied places (Bath, Utrecht, Girona, Boulder and Galway) and builds one page for judging them. The first run takes a few minutes, because it calls shared servers slowly on purpose. Answers are saved in `.cache/`, so later runs are quick.

| Command                                                     | What it does                                  |
| ----------------------------------------------------------- | --------------------------------------------- |
| `npm run dev`                                               | Runs the app at http://localhost:3000         |
| `npm run check`                                             | Every check and test, plus a production build |
| `npm test`                                                  | Unit tests                                    |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | One check at a time                           |
| `npm run format`                                            | Fixes formatting                              |
| `npm run loops -- --places=bath,galway`                     | Loops for only some places                    |
| `npm run loops -- --engine=ors`                             | Only one routing engine (`brouter` or `ors`)  |
| `npm run loops -- --offline`                                | Saved answers only, for retuning the scoring  |

To include openrouteservice, copy `.env.example` to `.env.local` and add a key. Without one it is skipped.

## How a loop is made

1. **Rule out water.** One lookup finds the directions where a loop would run into the sea or a lake.
2. **Place a ring.** Three points on a circle through the start, in three directions as far apart as the land allows.
3. **Route through it.** openrouteservice joins the points by road.
4. **Fill in road types.** openrouteservice reports B-roads and farm lanes as the same thing, so the real types come from OpenStreetMap.
5. **Cut dead ends.** Any there-and-back to reach a point is removed. This needs no extra call.
6. **Use what was learned.** Three more calls fix a promising loop's length, narrow detours, footpaths or busy roads, or try a direction between the ones that worked best.
7. **Judge.** Loops are rejected for being the wrong length, retracing themselves, or using main roads, ferries, long walks or the wrong surface. The rest get a score out of 100.
8. **Pick.** Up to three that mostly use different roads. If nothing passes, near misses are offered and labelled as falling short. If nothing comes close, it says so.

Each request is limited to six routing calls, plus the one lookup in step 1, which has its own quota.

## Why openrouteservice

Both engines made loops for the same five places on 27 December 2026. Main and secondary road shares were then measured the same way for both, from OpenStreetMap. Ranges cover the loops offered.

| Place and request              | openrouteservice, our loops        | BRouter                        |
| ------------------------------ | ---------------------------------- | ------------------------------ |
| Bath, 40 km, quiet             | 3 loops, 3 to 7% main or secondary | 3 loops, 6 to 15%              |
| Utrecht, 32 km, flat and quiet | 3 loops, 0 to 1%                   | 3 loops, 0 to 1%               |
| Girona, 70 km, hilly road ride | 1 loop, 1,029 m climbing           | 3 loops, 751 to 879 m climbing |
| Boulder, 50 km, flat and quiet | 1 near miss                        | 2 near misses                  |
| Galway, 45 km, quiet           | Nothing good enough                | 1 loop, 31%                    |

BRouter does better in Boulder and Galway because it can be steered away from traffic. But its public server isn't meant for apps and often dropped requests, so using it would mean paying for a server. openrouteservice is hosted, free up to 2,000 routes a day, and usually answers in about a second. The app talks to either through one interface, so this can change later.

openrouteservice also has its own loop generator. Ours did better in four of the five places and isn't tied to its 100 km limit.

## Usage limits

Every limit is checked on the server, before the call it protects. All can be changed with environment variables, listed in `.env.example`.

| Limit                           | Starting value                                              |
| ------------------------------- | ----------------------------------------------------------- |
| Message length                  | 500 characters                                              |
| Requests per visitor            | 5 a minute, 20 a day                                        |
| Claude calls per request        | 2, plus 1 retry                                             |
| Claude budget for the whole app | $2 a day                                                    |
| Routes per request              | 6                                                           |
| Routes for the whole app        | 1,600 a day and 32 a minute, which is 80% of the free quota |

- **Simultaneous requests can't overspend.** A call first reserves the most it could cost. Checking and counting happen in one step inside Redis, so two requests can't both take the last of the budget. The reservation is corrected to the real cost afterwards.
- **If usage can't be counted, nothing paid runs.** That covers a missing store as well as one that is down.
- **Visitors are counted by a code that changes daily.** The app doesn't store their addresses.

## Known limits

- **"Quiet" is an estimate** from the type of road. It is never measured traffic.
- **openrouteservice can't be told to prefer quiet roads.** Busy ones are only blocked after a first try, so places with few alternatives, such as Galway, can end up with no loop.
- **Road types need Overpass**, a free shared OpenStreetMap service. If it is down, loops are still made, but the app can't tell a B-road from a lane and says so.
- **BRouter is for comparison only.** When its public server is full it kills the request that has run longest, so slow searches fail most often.

## Data and credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- Routing © [openrouteservice](https://openrouteservice.org/) by HeiGIT, and [BRouter](https://brouter.de/) for comparison
- Map tiles by [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/)
