# Lanewise

Lanewise turns a plain-English request, such as _"2 hours, mostly flat, quiet roads, coffee halfway"_, into real bike loops you can ride, shown on a map.

![Three loops from Bath on a map, with distance, climbing and an elevation profile for the selected one](docs/images/bath-loops.png)

_Real loops for "40 km on quiet lanes". This is the review page used to judge the routes. The app's own screen isn't built yet._

> **Status: work in progress, 2 of 5 milestones done.** Finding and scoring loops works. The app that visitors will use doesn't exist yet. This page marks what is **built** and what is **planned**.

**Contents:** [What works today](#what-works-today) · [Using Lanewise](#using-lanewise) · [Architecture](#architecture) · [How a loop is made](#how-a-loop-is-made) · [How loops are judged](#how-loops-are-judged) · [Usage limits](#usage-limits) · [Place search](#place-search) · [When something fails](#when-something-fails) · [Privacy and security](#privacy-and-security) · [Run it yourself](#run-it-yourself) · [Testing](#testing) · [Key decisions](#key-decisions) · [Known limitations](#known-limitations) · [Credits](#credits)

## What works today

| Part                                                      | Status                                          |
| --------------------------------------------------------- | ----------------------------------------------- |
| Finding, repairing and scoring loops                      | **Built**, tested on real routes in five places |
| Page for judging loops, with map and elevation profile    | **Built**                                       |
| Place search, including "which Bath?"                     | **Built**, not connected to a screen            |
| Usage limits and budget                                   | **Built**, not connected to a screen            |
| Format for a ride request                                 | **Built**, not connected to Claude              |
| Typing a request and seeing loops in the app              | Planned, milestone 3                            |
| Claude reading requests and comparing loops               | Planned, milestone 3                            |
| Café and viewpoint stops, chat changes, GPX, saved routes | Planned, milestone 4                            |
| Design pass, evaluation, public release                   | Planned, milestone 5                            |

## Using Lanewise

### Today: the review page

`npm run loops` makes loops for five places and builds one page for judging them. On that page you can:

- **Switch place, and switch routing engine** to compare the same request on each.
- **Pick a loop** to highlight it and see its distance, climbing, road types, surface and score.
- **Point at the elevation profile** to see that spot on the map. The arrow keys work too.
- **See what is wrong with a loop.** Busy roads and ground covered twice are drawn on the map. Loops that were left out can be opened, with the reasons.
- **Record a verdict** on each loop and copy them all as text.

### Planned: the app

1. **Describe the ride.** Type a request in your own words, or click an example. Name a place, or use the area the map is showing. There is nothing to sign up for.
2. **Settle anything unclear.** If several places share a name, you choose from the real ones. Anything the app assumed, such as the type of bike, is shown.
3. **Compare two or three loops** on the map, with their trade-offs in plain words. If a request couldn't be fully met, the app says so.
4. **Change it by chatting:** "make it shorter", "avoid that main road", "add a castle". Each change is shown and can be undone.
5. **Take it with you.** Download a GPX file, which bike computers and apps such as Komoot can open, or save the route in your browser.

An optional "How this was planned" panel will show each step with its real data.

## Architecture

### The main rule

**Claude never supplies a geographic fact.** It will turn a request into a structured plan, and later explain results using data it is given. Coordinates, distances, climbing, road names and places only ever come from a routing engine, map data or ordinary code. The plan format has no field for coordinates or climbing, and rejects any that are added.

### Overview

Solid boxes are built. Dashed boxes are planned.

```mermaid
flowchart TB
  UI["App screen<br/>map, chat, saved routes"]:::planned
  API["Server route<br/>one request, one allowance"]:::planned
  AI["Claude<br/>reads requests, explains results"]:::planned
  STOPS["Stops<br/>cafés, viewpoints, castles"]:::planned

  LIMITS["Usage limits<br/>src/limits"]
  PLAN["Ride plan format<br/>src/plan"]
  GEO["Place search<br/>src/geocoding"]
  LOOPS["Loop generator<br/>src/loops"]
  ROADS["Road types<br/>src/roads"]
  ROUTING["Routing engines<br/>src/routing"]
  REVIEW["Review page<br/>scripts, review"]

  REDIS[("Upstash Redis")]
  ORS(["openrouteservice"])
  OVERPASS(["Overpass<br/>OpenStreetMap"])
  BROUTER(["BRouter<br/>comparison only"])

  UI -.-> API
  API -.-> LIMITS
  API -.-> AI
  API -.-> GEO
  API -.-> LOOPS
  API -.-> STOPS
  AI -.-> PLAN
  STOPS -.-> OVERPASS

  REVIEW --> LOOPS
  LOOPS --> ROUTING
  LOOPS --> ROADS
  ROUTING --> ORS
  ROUTING --> BROUTER
  ROADS --> OVERPASS
  GEO --> ORS
  LIMITS --> REDIS

  classDef planned stroke-dasharray: 5 5
```

### Outside services sit behind small interfaces

The rest of the code only knows the interface, so a service can be swapped, and tests can use a fake.

| Interface         | Job                                              | Implementations                                |
| ----------------- | ------------------------------------------------ | ---------------------------------------------- |
| `RoutingProvider` | Route through points, and check for roads nearby | openrouteservice, BRouter                      |
| `RoadSource`      | Look up the real type of the bigger roads nearby | Overpass                                       |
| `Geocoder`        | Find real places by name                         | openrouteservice                               |
| `LimitStore`      | Check and count usage in a single step           | Redis for the live app, memory for development |
| `PlaceFinder`     | Find stops along a route                         | Planned                                        |

Two of these are combined by wrapping. `withRoadTypes` adds road types to any routing engine, and `withLimits` counts every call before it is made. The loop generator can't tell the difference.

A route has the same shape whichever engine made it: a list of points with heights, and for each step between two points its road type, surface, name, and whether it can be ridden.

### Folders

| Folder              | What is in it                                                       |
| ------------------- | ------------------------------------------------------------------- |
| `src/loops`         | Making, trimming, measuring, scoring and choosing loops             |
| `src/routing`       | The routing interface, its two engines, and the wrapper for limits  |
| `src/roads`         | Real road types from OpenStreetMap                                  |
| `src/geocoding`     | Place search, and deciding which place was meant                    |
| `src/plan`          | The ride plan format, and turning time into distance                |
| `src/limits`        | Limits, their settings, and the two stores                          |
| `src/places`        | The interface for stops. Nothing behind it yet                      |
| `src/geo`           | Distances, headings and projections                                 |
| `src/server`        | Settings, visitor codes and the live limits. Never sent to browsers |
| `src/app`           | The Next.js app. A placeholder page for now                         |
| `scripts`, `review` | The loop script and the review page                                 |
| `tests`             | Tests, with recorded answers from the real services                 |

**Built with** Next.js 16 (App Router), React 19, strict TypeScript, Zod, MapLibre GL, Upstash Redis and Vitest.

## How a loop is made

Routing engines are good at getting from A to B. A pleasant loop back to the start is a different problem, and most of the work here goes into it. The code is in [`src/loops/generate.ts`](src/loops/generate.ts).

```mermaid
sequenceDiagram
  participant G as Loop generator
  participant O as openrouteservice
  participant M as Overpass

  Note over G,M: The road type lookup runs alongside the routing
  G->>M: Which bigger roads are around here?
  G->>O: Which of these 12 directions have roads? (1 lookup)
  O-->>G: Rules out sea and lakes
  G->>O: First wave: up to 3 loops, far apart
  O-->>G: Routes
  M-->>G: Real road types
  Note over G: Cut dead ends, measure, judge
  G->>O: Second wave: up to 3 repairs or new directions
  O-->>G: Routes
  Note over G: Judge again, keep up to 3 different loops
```

1. **Rule out water.** For 12 directions, one lookup checks that every point of the loop would have a road within 1 km.
2. **Place a ring.** Each loop is steered through three points on a circle that passes through the start. The circle is drawn smaller than the distance asked for, because roads wind: finished loops come out about 16% longer than their circle.
3. **Route through it,** in up to three directions as far apart as the land allows.
4. **Fill in road types.** openrouteservice reports a busy B-road and a farm lane as the same thing. Each stretch is matched to the real road underneath it, within 9 metres and pointing the same way, so a main road that is only crossed doesn't count.
5. **Cut dead ends.** When a circle point lands up a dead-end lane, the route goes in and comes back out. Both ends meet at one junction, so that part can be removed without another call.
6. **Use what was learned.** Each loop from the first wave gets one follow-up, chosen in this order:

   | If the loop                     | Then                                                                               |
   | ------------------------------- | ---------------------------------------------------------------------------------- |
   | Has narrow detours or footpaths | Ask again, passing through its good parts only                                     |
   | Is only let down by busy roads  | Ask again with small blocks along those roads, spaced so they can still be crossed |
   | Is good but the wrong length    | Ask again with the circle resized                                                  |
   | Has any other problem           | Try a new direction, next to whichever worked best                                 |

7. **Judge and choose,** as described below.

This uses at most six routing calls, plus the lookup in step 1.

## How loops are judged

The code is in [`src/loops/score.ts`](src/loops/score.ts). A loop must first pass every rule here. If it only just misses the ones marked "near miss", it can still be offered, labelled with what falls short.

| Rejected if                                                  | When quiet roads were asked for | Otherwise | Near miss allowed |
| ------------------------------------------------------------ | ------------------------------- | --------- | ----------------- |
| The distance is off by more than                             | 20%                             | 20%       | Up to 35%         |
| Main roads make up more than                                 | 10%                             | 20%       | 10 points more    |
| Busy road in one go is longer than                           | 3 km                            | 10 km     | 3 km more         |
| A road bike would be on unpaved ground for more than         | 5%                              | 5%        | Up to 10%         |
| The same ground is covered twice for more than               | 15%                             | 15%       | No                |
| An out-and-back spur is longer than                          | 400 m                           | 400 m     | No                |
| The bike must be walked, away from the start, for more than  | 600 m                           | 600 m     | No                |
| Narrow detours make up more than                             | 30%                             | 30%       | No                |
| It needs a ferry, or is squashed almost into an out-and-back | Always                          | Always    | No                |

Each loop also starts with 100 points and loses some for each weakness. The most it can lose is 40 for traffic (24 if quiet roads weren't asked for), 30 for repeated ground, 30 for climbing that doesn't suit the request, 30 for surface, 25 for distance, 22 for narrow detours, 18 for walking, 12 for fiddly turns and 8 for a squashed shape. Scores only compare loops for the same request.

**Choosing.** The best loops are kept, skipping any that shares more than half its route with a better one. If none passes, up to two near misses are offered. If there are none of those either, the answer is that nothing good was found.

**How "quiet" is estimated.** It comes from the type of road, never from measured traffic.

| Counted as       | Roads                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| **Quiet**        | Lanes, residential streets, cycle paths, tracks, and any road with its own separate cycle track |
| **Some traffic** | Tertiary roads, and secondary roads with a painted cycle lane                                   |
| **Busy**         | Other secondary roads, and all primary and trunk roads                                          |

**How climbing is measured.** Height data wobbles by a few metres, which would make a flat ride look hilly. A rise only counts once it passes 5 metres. The steepest climb is averaged over 300 metres, so one bad reading can't decide it.

## Usage limits

The live app will spend real money on each request, so every limit is checked on the server before the call it protects. The code is in [`src/limits`](src/limits).

| Limit                           | Starting value                                              |
| ------------------------------- | ----------------------------------------------------------- |
| Message length                  | 500 characters                                              |
| Requests per visitor            | 5 a minute, 20 a day                                        |
| Claude calls per request        | 2, plus 1 retry                                             |
| Claude budget for the whole app | $2 a day                                                    |
| Routing calls per request       | 6                                                           |
| Routing calls for the whole app | 1,600 a day and 32 a minute, which is 80% of the free quota |

- **Simultaneous requests can't overspend.** Before a call, the most it could cost is reserved. Checking and counting happen in one script inside Redis, which finishes before anything else starts, so two requests can't both take the last of the budget. Afterwards the reservation is corrected to the real cost.
- **If usage can't be counted, nothing paid runs.** That covers a store that is down and one that was never set up.
- **Bursts can't slip through.** Per-minute limits count the last 60 seconds at every moment, not each clock minute.
- **Nonsense settings stop the app.** A limit set to "unlimited" or a negative number is an error, not ignored.

All of them can be changed with the environment variables in [`.env.example`](.env.example). The message length has a setting but isn't enforced yet, because there is nowhere to send a message.

## Place search

The search service reports full confidence even in poor matches. Asked for "the Lake District", it answered "The Valley, Anguilla". So [`src/geocoding/resolve.ts`](src/geocoding/resolve.ts) decides for itself:

1. Keep only answers that contain the words asked for, ignoring accents and capitals.
2. Join answers within 25 km of each other, because a town is often listed again as a district.
3. If one place is left, use it. If several share the name but only one is near the map being shown, use that one.
4. Otherwise ask, offering up to five real places. Nothing is guessed.

## When something fails

| Problem                                  | What happens                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| One routing call fails                   | The other loops continue                                                                           |
| Every routing call fails                 | A clear error, kept separate from "there are no roads here"                                        |
| The routing quota runs out partway       | No more calls are made, and the loops found so far are used                                        |
| Overpass is down or gives half an answer | Loops are still made, with their vague roads marked as unknown and given no credit for being quiet |
| The water lookup fails                   | All directions are tried                                                                           |
| The usage store is down                  | Paid calls are refused                                                                             |
| A service answers in an unexpected shape | It is rejected. Every answer is checked before use                                                 |

## Privacy and security

- Keys are only used on the server. They are never committed or sent to a browser.
- Visitors are told apart by a code made from their address, a secret and the date. Without the secret it can't be traced back to an address, and it changes daily. Addresses aren't stored.
- Error messages name a faulty setting but never print its value.
- Planned with the app: text from visitors, OpenStreetMap and Wikipedia is treated as data, never as instructions to Claude. Numbers and names in Claude's explanations are checked against the real data before being shown.

## Run it yourself

You need Node 22.12 or later, 24, or 26 or later. The test runner doesn't support 23 or 25. With [nvm](https://github.com/nvm-sh/nvm), `nvm use` picks the right version.

```bash
git clone https://github.com/d-kilc/lanewise.git
cd lanewise
nvm use
npm install
cp .env.example .env.local
```

Then add a free [openrouteservice key](https://account.heigit.org/signup) to `.env.local` as `ORS_API_KEY`, and make some loops:

```bash
npm run loops
open review/out/index.html
```

The first run takes a few minutes, because it calls shared servers slowly on purpose. Answers are saved in `.cache/`, so later runs take seconds. Without a key, only BRouter is used.

| Command                                                     | What it does                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------- |
| `npm run loops -- --places=bath,galway`                     | Loops for only some places                                    |
| `npm run loops -- --engine=ors`                             | Only one routing engine (`brouter` or `ors`)                  |
| `npm run loops -- --offline`                                | Saved answers only, for retuning the scoring                  |
| `npm run dev`                                               | Runs the app, a placeholder for now, at http://localhost:3000 |
| `npm run check`                                             | Every check and test, plus a production build                 |
| `npm test`                                                  | Tests                                                         |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | One check at a time                                           |
| `npm run format`                                            | Fixes formatting                                              |

| Setting                                              | Needed for                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| `ORS_API_KEY`                                        | openrouteservice routes and place search                                  |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Counting usage in the live app. Development counts in memory without them |
| `VISITOR_HASH_SECRET`                                | Telling visitors apart. Any random text of 32 characters or more          |
| `LIMIT_…`                                            | Changing a usage limit. Optional                                          |

## Testing

`npm test` makes no network calls and needs no keys. Outside services are replaced by fakes or by real answers recorded earlier.

- **Loops:** built from simple shapes with a known flaw, such as a square with a dead end, to check that each flaw is found and repaired.
- **Engines and place search:** real recorded answers, plus errors, quota refusals and malformed replies.
- **Limits:** 200 simultaneous requests for 10 places, and 100 simultaneous Claude calls against one budget.

GitHub Actions runs every check, the tests and a production build on each push, without any keys. There the limit tests also run against a real Redis server.

## Key decisions

### openrouteservice instead of BRouter

Both engines made loops for the same five places on 27 December 2026. Main and secondary road shares were then measured the same way for both, from OpenStreetMap. Ranges cover the loops offered.

| Place and request              | openrouteservice, our loops        | BRouter                        |
| ------------------------------ | ---------------------------------- | ------------------------------ |
| Bath, 40 km, quiet             | 3 loops, 3 to 7% main or secondary | 3 loops, 6 to 15%              |
| Utrecht, 32 km, flat and quiet | 3 loops, 0 to 1%                   | 3 loops, 0 to 1%               |
| Girona, 70 km, hilly road ride | 1 loop, 1,029 m climbing           | 3 loops, 751 to 879 m climbing |
| Boulder, 50 km, flat and quiet | 1 near miss                        | 2 near misses                  |
| Galway, 45 km, quiet           | Nothing good enough                | 1 loop, 31%                    |

BRouter does better in Boulder and Galway because it can be steered away from traffic. But its public server isn't meant for apps and often dropped requests, so using it would mean paying for a server. openrouteservice is hosted, free for up to 2,000 routes a day, and usually answers in about a second.

### Our own loops instead of the engine's

openrouteservice has a loop generator. Ours did better in four of the five places, and it can be repaired and steered through chosen points, which stops will need.

### Other choices

- **Reject first, then score.** A single score would let a beautiful loop with 10 km of main road beat a plain, safe one.
- **No accounts or database in the first version.** Saved routes will live in the browser, behind one small interface, so a database can replace it later.
- **TypeScript 6, not 7.** The linter doesn't support version 7 yet.

## Known limitations

- **"Quiet" is an estimate** from the type of road.
- **openrouteservice can't be told to prefer quiet roads.** Busy ones are only blocked after a first try, so places with few alternatives can end up with no loop. Galway is one.
- **Loops will be limited to 5 to 100 km.** Beyond that, looking up road types for the whole area gets slow.
- **Five places is a small test.** Other landscapes will show problems these didn't.
- **Overpass is a free shared service.** It needs saved answers, and perhaps a replacement, before many people use the app.
- **Upstash itself is untested.** The Redis script is tested, but not yet on the hosted service.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License
- Routes and place search © [openrouteservice](https://openrouteservice.org/) by HeiGIT. Recorded answers in `tests/fixtures` are under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- [BRouter](https://brouter.de/) for comparison
- Map tiles by [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/)
- Place names also from [OpenAddresses](https://openaddresses.io/), [GeoNames](https://www.geonames.org/) and [Who's On First](https://whosonfirst.org/)
