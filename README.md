# Lanewise

Lanewise turns a plain-English request, such as _"2 hours, mostly flat, quiet roads, coffee halfway"_, into real bike loops you can ride, shown on a map.

**Try it: [lanewise-eta.vercel.app](https://lanewise-eta.vercel.app).** No account needed.

![The app showing "2 easy hours from Utrecht, flat and quiet": three loops on a map, a comparison table and a climb profile](docs/images/app-desktop.png)

_One of the four saved examples. Its loops came from openrouteservice and OpenStreetMap, and Claude wrote the comparison._

> **Status: online.** You can type a request, compare loops, change them by chatting, download a GPX file and save rides. The weak spot is the free map data server, which is often too busy. Then stops and some road types are missing, and the app says so.

**Contents:** [What works today](#what-works-today) · [Using Lanewise](#using-lanewise) · [Architecture](#architecture) · [What happens to a request](#what-happens-to-a-request) · [How Claude is used](#how-claude-is-used) · [How a loop is made](#how-a-loop-is-made) · [How a ride is changed](#how-a-ride-is-changed) · [Stops and their descriptions](#stops-and-their-descriptions) · [How loops are judged](#how-loops-are-judged) · [Usage limits](#usage-limits) · [Place search](#place-search) · [When something fails](#when-something-fails) · [Privacy and security](#privacy-and-security) · [Run it yourself](#run-it-yourself) · [Testing](#testing) · [Evaluation](#evaluation) · [Key decisions](#key-decisions) · [Known limitations](#known-limitations) · [Credits](#credits)

## What works today

| Part                                                           | Status                                                |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| Typing a request and seeing loops on a map                     | **Built**                                             |
| Comparing loops, with a climb profile, road types and surfaces | **Built**                                             |
| "How this was planned" panel                                   | **Built**                                             |
| Example rides that load at once and use no quota               | **Built**                                             |
| Finding, repairing and scoring loops                           | **Built**, tested on real routes in several countries |
| Usage limits and budget                                        | **Built**, tested on the hosted store itself          |
| Stops, with sourced descriptions                               | **Built**                                             |
| Changing a ride in your own words, with undo                   | **Built**                                             |
| GPX download, and rides saved in the browser                   | **Built**. Not yet opened in a cycling app            |
| Claude reading requests and changes, and comparing loops       | **Built**, and [measured](#evaluation)                |
| A public address                                               | **[Online](https://lanewise-eta.vercel.app)**         |
| Design pass                                                    | **Done**                                              |
| Evaluation set                                                 | **Done**, on two Claude models                        |

## Using Lanewise

### Planning a ride

1. **Describe the ride** in your own words, or press an example. Name a town, or name none and the ride starts from the middle of the map. There is nothing to sign up for.
2. **Settle anything unclear.** If several places share the name, you choose from the real ones. Anything the app assumed, such as the type of bike, is written under your request.
3. **Watch it work.** Each step shows real progress, such as "Comparing loops: 3 of up to 6 tried".
4. **Compare two or three loops.** The table shows distance, climbing, riding time and the share of quiet roads. Pick a loop there or on the map.
5. **Look closer.** The climb profile and the map are linked: point at one and the same spot is marked on the other. Dark edges on the line mean a busy road. Below are the road types, surfaces and the bigger roads used.
6. **Adjust it.** Switch between km and miles, or change your speed to get your own riding time. If you asked for a time and not a distance, you can search again at the new speed.
7. **Open "How this was planned"** to see the plan as data, where the start came from, and every loop that was tried, with its score and the reason it was left out.

If a request can't be fully met, the app says so first and calls the results the closest it found. If nothing is good enough, it shows no loop and explains what was wrong with the best try.

<img src="docs/images/app-phone.png" alt="The app on a phone after adding a castle to a ride: the map above, and a sheet with the old and new figures below" width="300">

On a phone the panel is a sheet with three heights. Drag its handle, or press it.

**Telling loops apart.** Each loop wears a cycling jersey: A is plain blue, B is pink with hoops, C is green with dots. The same pattern is drawn along its line, so nobody has to rely on colour.

**Keyboard and screen readers.** Everything works without a mouse. The loops are ordinary radio buttons, and the arrow keys move along the climb profile. The table and profile carry the same information as the map.

### Changing a ride

Type what you'd like to change in the box under the results, or press one of the suggestions.

| Say                                | What happens                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| "make it shorter", "a lot longer"  | The loop you picked is pulled in or pushed out, keeping its shape where the roads allow        |
| "add a castle", "past a café"      | A real place is found near your loop, and the loop is bent to pass it                          |
| "avoid the A366", "that main road" | That road is blocked. If it isn't clear which one you mean, you choose from the ones you're on |
| "flatter", "quieter", "head north" | New loops are looked for, and any that aren't flatter or quieter than yours are turned down    |
| "loop B, but start from Bradford"  | You can name another loop, or change the start                                                 |

You can also click a road on the map and press **Avoid this road**.

![A ride from Bath after pressing Shorter: the new loop on the map, the old one dashed, and both sets of figures side by side](docs/images/app-change.png)

**What changed** then shows the old and new figures side by side, the stops gained or lost, and the old loop as a dashed line on the map. **Undo** goes back one change at a time, up to 20.

If a change can't be made, your ride stays as it was and the app says why.

### Stops

Stops appear as pins, and in a list with the distance at which you reach them. Those you asked for are marked. Castles, historic sites and viewpoints that a loop happens to pass are listed too. Descriptions come from Wikipedia or Wikidata, with a link. Opening hours are shown as OpenStreetMap has them, with a reminder to check, because the app can't know whether somewhere is open.

### Taking it with you

- **Download GPX** gives you a standard route file for the loop you picked. Bike computers and apps such as Komoot can open these files. It includes heights and your stops.
- **Reloading the page keeps your ride** for as long as the tab is open. Undo can't go back past the reload.
- **Save** keeps the loop in this browser. **Saved** lists your rides, and you can rename, reopen, change or delete them there. Nothing is sent to a server, so they don't follow you to another device, and clearing the browser's data removes them.

### The review page

`npm run loops` makes loops for five test places and builds a page for judging them. It compares routing engines, marks busy roads and ground covered twice, lists the loops that were left out with the reasons, and records a verdict on each.

## Architecture

### The main rule

**Claude never supplies a geographic fact.** It turns a request into a structured plan, and later explains results using data it is given. Coordinates, distances, climbing, road names and places only ever come from a routing engine, map data or ordinary code. The plan format has no field for coordinates or climbing, and rejects any that are added.

### Overview

```mermaid
flowchart TB
  UI["App screen<br/>src/ui"]
  API["Server route<br/>src/app/api/plan"]
  RUN["Planning steps<br/>src/plan/run.ts"]
  AI["Claude, and the check on its text<br/>src/assistant"]
  CHANGE["Changes to a ride<br/>src/plan/change.ts"]
  STOPS["Stops and their texts<br/>src/places"]
  SAVED[("Saved rides<br/>in the browser")]
  GPX["GPX file<br/>src/gpx.ts"]

  LIMITS["Usage limits<br/>src/limits"]
  GEO["Place search<br/>src/geocoding"]
  LOOPS["Loop generator<br/>src/loops"]
  ROADS["Road types<br/>src/roads"]
  ROUTING["Routing engines<br/>src/routing"]

  REDIS[("Upstash Redis")]
  CLAUDE(["Claude API"])
  ORS(["openrouteservice"])
  OVERPASS(["Overpass<br/>OpenStreetMap"])
  WIKI(["Wikidata and Wikipedia"])
  EXAMPLES[("Example rides<br/>public/examples")]

  UI -->|request| API
  API -->|one event per line| UI
  UI --> EXAMPLES
  UI --> SAVED
  UI --> GPX
  API --> LIMITS
  API --> RUN
  RUN --> AI
  RUN --> GEO
  RUN --> LOOPS
  RUN --> CHANGE
  RUN --> STOPS
  AI --> CLAUDE
  LOOPS --> ROUTING
  LOOPS --> ROADS
  ROUTING --> ORS
  GEO --> ORS
  GEO --> OVERPASS
  ROADS --> OVERPASS
  STOPS --> OVERPASS
  STOPS --> WIKI
  LIMITS --> REDIS
  RUN -->|saved answers| REDIS
```

### Outside services sit behind small interfaces

The rest of the code only knows the interface, so a service can be swapped, and tests can use a fake.

| Interface         | Job                                              | Implementations                                |
| ----------------- | ------------------------------------------------ | ---------------------------------------------- |
| `Assistant`       | Read requests and changes, and compare loops     | Claude, or a keyword reader for development    |
| `RoutingProvider` | Route through points, and check for roads nearby | openrouteservice, BRouter                      |
| `RoadSource`      | Look up the real type of the bigger roads nearby | Overpass                                       |
| `Geocoder`        | Find real places by name                         | openrouteservice                               |
| `TownCentres`     | Find where a town's centre is                    | Overpass                                       |
| `LimitStore`      | Check and count usage in a single step           | Redis for the live app, memory for development |
| `PlaceFinder`     | Find cafés, castles, viewpoints and so on        | Overpass                                       |
| `PlaceGuide`      | Short texts about places, with their source      | Wikidata and Wikipedia                         |
| `SavedRides`      | List, save, rename and delete rides              | The browser's own storage                      |

Two of these are combined by wrapping. `withRoadTypes` adds road types to any routing engine, and `withLimits` counts every call before it is made. The loop generator can't tell the difference.

A route has the same shape whichever engine made it: a list of points with heights, and for each step between two points its road type, surface, name, and whether it can be ridden.

### Folders

| Folder              | What is in it                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `src/app`           | The page and the server route                                                                 |
| `src/ui`            | The screen: request box, map, comparison, changes, climb profile, planning panel              |
| `src/plan`          | The ride plan and change formats, the planning steps, and every message for when things fail  |
| `src/assistant`     | Claude: prompts, prices, calls, the check on its text, and the plain template used without it |
| `src/loops`         | Making, trimming, measuring, scoring and choosing loops                                       |
| `src/routing`       | The routing interface, its two engines, and the wrapper for limits                            |
| `src/roads`         | Real road types from OpenStreetMap                                                            |
| `src/geocoding`     | Place search, deciding which place was meant, and town centres                                |
| `src/limits`        | Limits, their settings, and the two stores                                                    |
| `src/cache`         | Saved answers, so the same question isn't sent twice                                          |
| `src/server`        | Settings, request handling, visitor codes and the log. Never sent to browsers                 |
| `src/places`        | Finding real places and their descriptions                                                    |
| `src/saved`         | Rides kept in the browser                                                                     |
| `src/geo`           | Distances, headings and projections                                                           |
| `scripts`, `review` | The example builder, the loop script and the review page                                      |
| `tests`, `e2e`      | Unit and server tests, and browser tests with their fake services                             |

**Built with** Next.js 16 (App Router), React 19, strict TypeScript, Zod, MapLibre GL with OpenFreeMap tiles, the official Anthropic SDK, Upstash Redis, Vitest and Playwright.

## What happens to a request

The browser sends one request to `/api/plan`. The answer comes back as a stream with one JSON event on each line, so progress and loops appear as soon as they exist.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant C as Claude
  participant D as Map services

  B->>S: "35 km from Freiburg on a gravel bike"
  Note over S: From our own page? Valid? Within this visitor's limits?
  S->>C: 1. Read the request
  C-->>S: Ride plan, checked against its format
  S-->>B: Looking for about 35 km
  S->>D: 2. Find the place and its centre
  D-->>S: Freiburg im Breisgau, or Freiburg (Elbe)?
  S-->>B: Which Freiburg?
  B->>S: The first one. The plan comes back with it, so Claude isn't asked again
  S->>D: 3. Make up to six loops
  D-->>S: Routes and road types
  S-->>B: Comparing loops: 3 of up to 6 tried
  Note over S: 4. Score them, keep the best that differ
  S-->>B: The loops, already on the map
  S->>C: 5. Compare them, using only these figures
  C-->>S: Text
  Note over S: Check every figure, name and claim
  S-->>B: The comparison
```

The code is in [`src/plan/run.ts`](src/plan/run.ts). The loops are sent before the comparison is written, so nobody waits for prose to see a map. If the visitor leaves, the work stops.

## How Claude is used

Claude is called at most twice for each request, plus one retry shared between the two calls. Suggestions, such as **Shorter**, are ready-made changes, so they skip the first call.

**Reading.** Claude gets the visitor's words and fills in a fixed form: place, distance or time, bike, hills, quiet roads, stops, things to avoid, and what it had to assume. The API is told to answer only in that format, and the answer is checked again with Zod. The words are sent as data, separate from the instructions.

**Reading a change.** Claude gets the new message, the current plan and a short summary of the loops, never the earlier conversation, so the tenth change costs no more than the first. Its form has choices such as "shorter, by some", never an amount in metres. It can also answer that this is a new ride, that nothing here asks for a change, or that it is unclear which road is meant. If it picks a road that nobody named and others fit too, code asks the rider instead.

**Explaining.** Claude gets a short list of facts, already written out as text, such as "42.9 km" and "13% at 23.6 km". It is told to use nothing else. Code also decides who is quietest, shortest and so on, and only when the gap is big enough to notice.

**Checking.** Before anyone sees the text, [`src/assistant/check.ts`](src/assistant/check.ts) turns it down if it:

- has a figure that isn't in the facts for that loop. Rounding to a whole number is allowed
- names a road or place that isn't in the facts
- ranks loops wrongly, such as calling one the quietest, or the one with the most climbing, when another is
- says that nothing matched the request when something did. If nothing did, code adds that sentence itself
- uses a word from the code, such as a field name
- says they asked for a distance when they gave a time
- claims something the data can't show, such as good views, safety or an open café

A failed check, a refusal, cut-off text or a timeout all lead to the same result: a plain template fills in the comparison from the same facts, and the planning panel says why. Good text is sometimes turned down too. That is the cheaper mistake.

**Refusals aren't passed to another model.** The API can retry a refused request on a second model by itself. That is left off, because those extra calls would get around the limit on calls per request.

**The model** is Claude Haiku 5.5. `CLAUDE_MODEL` can set another, such as Opus 5.6, which requires Anthropic to keep requests for 30 days. Raise `LIMIT_CLAUDE_USD_PER_DAY` along with it, because $0.50 covers only about 16 Opus requests a day. The comparisons in the four saved examples were written by Opus. [Evaluation](#evaluation) shows what the choice costs in quality.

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

## How a ride is changed

The code is in [`src/plan/change.ts`](src/plan/change.ts) and [`src/loops/design.ts`](src/loops/design.ts). The server keeps nothing between requests: the browser sends back the plan and a compact outline of the loops, and all of it is checked like any other input.

1. **Work the change into the plan.** Code does all the arithmetic. "Shorter" means 25% shorter than the loop you're looking at, "a little shorter" 12% and "a lot" 45%.
2. **Start from your loop.** Points along it are kept, so whatever you didn't ask to change mostly stays. A shorter loop follows yours out and home again, with a cut across in between. A longer one has its far side pushed further away. For a stop, the loop goes out of its way to pass the place. Points on a road to avoid are dropped.
3. **Try new loops beside it,** in case yours can't be changed that way. The limit of six routing calls still applies.
4. **Check that the change happened.** A loop counts as a near miss if it isn't shorter after "shorter", isn't flatter after "flatter", or still uses the avoided road for more than 250 m. Passing right by the start or a chosen stop is allowed.
5. **Keep your own loop first** if it passes, and say so if it doesn't.

**Avoiding a road.** The name is matched to the roads of your loop. Small blocks, 12 m in radius, go where your loop used it and along the rest of the road where OpenStreetMap knows it. They leave gaps, so the road can still be crossed. The brief for this app allows one large avoided area; many small ones work with the same service and leave the lanes around the road open.

**When it can't be done,** such as a castle with none in reach, nothing is changed. Half a change would be worse than none.

## Stops and their descriptions

1. **Find real places.** One Overpass lookup covers the area a loop of this length can reach. It asks for the kinds of stop wanted, plus castles, historic sites and viewpoints.
2. **Build the loop through them.** The routing engine's own loops can't pass a chosen place, so the circle is drawn through the start and the stop. "Halfway" and "near the end" decide where on the circle it goes. If no loop of that length can reach a stop, it is left out and the app says so.
3. **Describe them.** Wikidata gives one line for every place in a single call, and says which Wikipedia article belongs to it. Up to four articles are then read, stops you asked for first. This runs after the loops are shown, so it never delays the map.

The texts are shown as they came, shortened, with a link to the source. Claude also gets them, marked as data, so it can say what a stop is. Anyone can edit Wikipedia, so its answer is checked in code like all the rest: a figure, name or claim that isn't in the facts is turned down.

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

Each request spends real money, so every limit is checked on the server before the call it protects. The code is in [`src/limits`](src/limits).

| Limit                           | Starting value                                              |
| ------------------------------- | ----------------------------------------------------------- |
| Message length                  | 500 characters                                              |
| Requests per visitor            | 5 a minute, 20 a day                                        |
| Claude calls per request        | 2, plus 1 retry                                             |
| Claude budget for the whole app | $0.50 a day                                                 |
| Routing calls per request       | 6                                                           |
| Routing calls for the whole app | 1,600 a day and 32 a minute, which is 80% of the free quota |

- **Simultaneous requests can't overspend.** Before a call, the most it could cost is reserved. Checking and counting happen in one script inside Redis, which finishes before anything else starts, so two requests can't both take the last of the budget. Afterwards the reservation is corrected to the real cost.
- **If usage can't be counted, nothing paid runs.** That covers a store that is down and one that was never set up.
- **Bursts can't slip through.** Per-minute limits count the last 60 seconds at every moment, not each clock minute.
- **Nonsense settings stop the app.** A limit set to "unlimited" or a negative number is an error, not ignored.

- **Retries count.** The Anthropic library's own retries are switched off, so every call passes through the limits.
- **Costs are never guessed low.** A reservation counts each byte of text as a whole token. If a call times out, its full reservation stays spent, because it may still be billed.
- **Saved answers are free.** Places, town centres, routes and road types are remembered for a day to a week, and only calls that really go out are counted. All but the routes are also kept in Redis, compressed, so every copy of the app can use them.
- **Map areas come in a few sizes.** Rides of 32 and 33 km from the same place then share one saved answer, and a shorter version of a ride uses the area that was looked up for it.
- **Saved answers can't crowd out the counters.** Both live in the same small database, so only 25 MB may be added a day. That keeps it below its limit, and the counters working.

When a limit is reached, the app says which one and when to come back. The examples keep working, because they are ordinary files.

All of them can be changed with the environment variables in [`.env.example`](.env.example).

## Place search

The search service reports full confidence even in poor matches. Asked for "the Lake District", it answered "The Valley, Anguilla". So [`src/geocoding/resolve.ts`](src/geocoding/resolve.ts) decides for itself:

1. Keep only answers that contain the words asked for, ignoring accents and capitals.
2. Join answers within 25 km of each other, because a town is often listed again as a district.
3. If one place is left, use it. If several share the name but only one is near the map being shown, use that one.
4. Otherwise ask, offering up to five real places. Nothing is guessed.

**Then it finds the centre.** The search answers with the middle of the whole municipality. For Freiburg that is 6 km from the city, in the Black Forest. OpenStreetMap marks town centres, so a second lookup moves the start there. In a check of ten towns, the search was between 0.3 and 6 km off wherever a centre was marked. If the lookup fails, the search result is used.

## When something fails

| Problem                                     | What happens                                                                                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One routing call fails                      | The other loops continue                                                                                                                                         |
| Every routing call fails                    | A clear error, kept separate from "there are no roads here"                                                                                                      |
| The routing quota runs out partway          | No more calls are made, and the loops found so far are used                                                                                                      |
| Overpass is down or gives half an answer    | It is asked once more after the ten seconds it asks for. Then loops are still made, with their vague roads marked as unknown and given no credit for being quiet |
| The water lookup fails                      | All directions are tried                                                                                                                                         |
| The usage store is down                     | Paid calls are refused                                                                                                                                           |
| Saved answers can't be read                 | The real service is asked, after two seconds at most                                                                                                             |
| Claude can't be reached                     | The visitor is told, and the examples still work                                                                                                                 |
| Claude's comparison fails its check         | A plain template is used instead                                                                                                                                 |
| Places can't be looked up                   | A new ride goes ahead and says the stops are missing. A change is not made, and the ride is kept                                                                 |
| Wikipedia or Wikidata is down               | Stops are shown without a description                                                                                                                            |
| The browser's storage is full or blocked    | The app says the ride couldn't be saved, and the GPX download still works                                                                                        |
| The connection drops after the loops arrive | The loops stay, and the browser fills in the plain comparison                                                                                                    |
| The map can't load                          | The comparison and climb profile still work                                                                                                                      |
| The page itself breaks                      | A short apology with a "Start again" button. Saved rides are kept                                                                                                |
| A service answers in an unexpected shape    | It is rejected. Every answer is checked before use                                                                                                               |

## Privacy and security

- Keys are only used on the server. They are never committed or sent to a browser.
- Visitors are told apart by a code made from their address, a secret and the date. Without the secret it can't be traced back to an address, and it changes daily. Addresses aren't stored.
- Error messages name a faulty setting but never print its value.
- Text from visitors, OpenStreetMap, Wikipedia and Wikidata is treated as data, never as instructions to Claude.
- Saved rides stay in the visitor's browser.
- Map answers are shared between visitors, but not who asked. The place searched for only appears as a code.
- Each request writes one log line with its result, time, tokens and cost. The log has no field for the visitor's words, location or address, and a test checks that none of them appear.
- The server route only answers the app's own page, so another website can't spend its budget.
- The page may only load its own files and the map tiles. A content security policy blocks everything else, and other sites can't show the app inside a frame.
- The app only ever uses the Claude key it is given. It ignores any personal sign-in on the computer it runs on.

## Run it yourself

You need Node 22.12 or later, 24, or 26 or later. The test runner doesn't support 23 or 25. With [nvm](https://github.com/nvm-sh/nvm), `nvm use` picks the right version.

```bash
git clone https://github.com/d-kilc/lanewise.git
cd lanewise
nvm use
npm install
cp .env.example .env.local
```

Then add a free [openrouteservice key](https://account.heigit.org/signup) to `.env.local` as `ORS_API_KEY`, and start the app:

```bash
npm run dev
```

Open http://localhost:3000. Without a Claude key, requests are read by a simple keyword reader. It copes with sentences like "30 km from Ely, flat and quiet" and little more, and the planning panel says it was used. To use Claude, add `ANTHROPIC_API_KEY`, ideally from its own workspace with a monthly spend limit.

| Command                                                     | What it does                                                                                                                                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                               | Runs the app at http://localhost:3000                                                                                                                                  |
| `npm run examples`                                          | Rebuilds the example rides, from saved routing answers. Add `-- --live` to fetch missing ones, and `--claude` (paid, about $0.10) to have Claude read and compare them |
| `npm run loops`                                             | Makes loops for the test places and builds `review/out/index.html`. The first run is slow on purpose, to go easy on shared servers                                     |
| `npm run loops -- --places=bath,galway`                     | Only some places. `--engine=ors` or `brouter` picks an engine, and `--offline` uses saved answers only                                                                 |
| `npm run evaluate`                                          | Shows what the evaluation would cost, and calls nothing. See [Evaluation](#evaluation)                                                                                 |
| `npm run check`                                             | Every check and test except the browser tests, plus a production build                                                                                                 |
| `npm test`                                                  | Unit and server tests                                                                                                                                                  |
| `npm run test:upstash`                                      | The usage limits again, on your own Upstash database. Free, and its test entries disappear within a minute                                                             |
| `npm run test:browser`                                      | Browser tests. Needs Chrome, and `npm run dev` must be stopped first                                                                                                   |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | One check at a time                                                                                                                                                    |
| `npm run format`                                            | Fixes formatting                                                                                                                                                       |

| Setting                                                      | Needed for                                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `ORS_API_KEY`                                                | openrouteservice routes and place search                                         |
| `ANTHROPIC_API_KEY`                                          | Reading requests and writing comparisons. Without it, production refuses to plan |
| `CLAUDE_MODEL`                                               | Another Claude model. Optional                                                   |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`         | Counting usage in the live app. Development counts in memory without them        |
| `VISITOR_HASH_SECRET`                                        | Telling visitors apart in the live app. Any random text of 32 characters or more |
| `LIMIT_…`                                                    | Changing a usage limit. Optional                                                 |
| `ROUTING_URL`, `GEOCODING_URL`, `ROADS_URL`, `WIKIMEDIA_URL` | Using your own servers for these services. Optional                              |
| `CONTACT`                                                    | A public address that Wikipedia and OpenStreetMap can use to reach you. Optional |

### Putting it online

The app is set up for [Vercel](https://vercel.com) with an [Upstash](https://upstash.com) Redis database, and both have a free plan. Vercel's is for non-commercial use only.

1. In Upstash, create a Redis database.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Under **Environment Variables**, add the first five settings in the table above, except `CLAUDE_MODEL`. Pasting the lines of `.env.local` into the first field adds them all.
4. Press **Deploy**.

[`vercel.json`](vercel.json) runs the server part in Ohio (`cle1`), next to the database. If yours is elsewhere, change it to match, because every paid call checks the limits first.

Without a database, a visitor secret or a Claude key, the live app shows its examples and refuses to plan. That is on purpose.

### What it costs to run

| Service                       | Cost                   | At its limit                                                                             |
| ----------------------------- | ---------------------- | ---------------------------------------------------------------------------------------- |
| Vercel, Hobby plan            | Free                   | The site can be paused until the owner resumes it. This plan isn't charged for extra use |
| Upstash, Free plan            | Free                   | Planning stops if the limits can't be checked                                            |
| openrouteservice and map data | Free                   | The app stops at 80% of the daily quota                                                  |
| Claude                        | About $0.001 a request | The app stops at $0.50 a day, and a monthly limit in the Claude Console sits behind that |

So Claude is the only running cost. The example rides use none of it.

## Testing

`npm test` makes no network calls and needs no keys. Outside services are replaced by fakes or by real answers recorded earlier.

- **Loops:** built from simple shapes with a known flaw, such as a square with a dead end, to check that each flaw is found and repaired.
- **Engines and place search:** real recorded answers, plus errors, quota refusals and malformed replies.
- **Claude:** refusals, cut-off and malformed answers, timeouts and overload, with the exact cost charged in each case.
- **The check on Claude's text:** made-up figures, wrong units, true figures given to the wrong loop, invented roads and claims the data can't support.
- **Changes:** the arithmetic, reshaping a loop, bending it to a stop, keeping off a road, and leaving the ride alone when a change can't be made.
- **GPX and saved rides:** the order and escaping of the file's parts, and storage that is full, blocked or damaged.
- **The server route:** the whole path from words to loops, every way it can fail, and what the log may contain.
- **Limits:** 200 simultaneous requests for 10 places, and 100 simultaneous Claude calls against one budget.

`npm run test:browser` drives the real app in Chrome at desktop and phone sizes, against fake services on the same computer. It covers a first visit, a request through to loops, changing them with words and buttons, undo, the GPX download, avoiding a road, saved rides, a reload, the place question, miles and speed, a reached limit, a wrong address, the phone sheet, seven window sizes from a small phone to a wide desktop, and an automatic WCAG AA scan of the main states. That scan can't find every accessibility problem.

GitHub Actions runs every check, both sets of tests and a production build on each push, without any keys. There the limit tests also run against a real Redis server. `npm run test:upstash` runs them on the hosted database the live app uses.

## Evaluation

The tests above check the code. The evaluation asks something else: how well are people's words understood, and what does that cost? It has 20 requests and 8 changes. Some are plain. Others are vague, contradictory, impossible, in German or French, not about cycling at all, or try to override the instructions.

Each one runs through the same code as a visitor's request, on real roads, and is scored on:

- **Understanding:** every point the message makes, such as the place, the length in the rider's own unit, a café halfway, or a wish that has to be admitted as impossible.
- **Loops:** how far they are from the distance asked for, and whether they pass the stops asked for.
- **Invented facts:** how many of Claude's texts the fact check turned down. Every text is also saved in a report for a person to read, because the check can't prove that a text is right.
- **Speed and cost** of each call.

The app uses Haiku. It is a demonstration, and Haiku costs about a fortieth of what Opus does while understanding nearly as much. It writes wrong comparisons more often, and the fact check is there to stop them.

Results from 28 December 2026. The keyword reader is the free stand-in for development, and the mark Claude has to beat.

|                                                | Keyword reader  | Claude Haiku 5.5 | Claude Opus 5.6   |
| ---------------------------------------------- | --------------- | ---------------- | ----------------- |
| Understood completely                          | 15 of 28 (54%)  | 27 of 28 (96%)   | 28 of 28 (100%)   |
| Single points understood                       | 85 of 103 (83%) | 104 of 105 (99%) | 105 of 105 (100%) |
| Comparisons turned down by the fact check      | –               | 6 of 23 (26%)    | 2 of 23 (9%)      |
| Typical time for a Claude call                 | –               | 1.5 s            | 2.2 s             |
| Cost for each request                          | Free            | $0.0008          | $0.03             |
| Rides with loops that fit everything asked for | 18 of 20 (90%)  | 19 of 23 (83%)   | 18 of 22 (82%)    |
| Loops off the distance asked for, on average   | 6.2%            | 7.2%             | 7.3%              |
| Stops asked for that loops pass                | 17 of 18 (94%)  | 15 of 16 (94%)   | 12 of 13 (92%)    |

- **The last three rows measure the loops, not the reader.** Claude notices more wishes, so there is more for a loop to fit. One ride is missing for the keyword reader and one for Opus, because the map server failed.
- **Four of Haiku's six rejected texts ranked the loops wrongly,** such as giving "the most quiet roads" to the loop with the second most. The check caught them, and the plain template was shown instead.
- **Haiku's other two and both of Opus's were turned down for harmless wording** that the check took too literally, such as "over 400 m" for 407 m and 431 m. It has since learned those forms.
- **The texts that passed were read once more** by Claude Code, the AI assistant this app was built with. It found nothing false in Opus's. Nobody has checked them by hand.
- **Running it improved the app.** "Avoid that main road" failed at first because the app gave Claude a list of roads with one of the two candidates cut off. The instructions and the check were also changed between runs, and these are the results after that. So the set has been used for tuning, and new requests may score a little lower. One rule came later still and hasn't been measured: a ride asked for as a time no longer gets "the 32 km you asked for".

Every case is in [`evals/results`](evals/results).

```bash
npm run evaluate                                      # shows the cost, and calls nothing
npm run evaluate -- --run --model=stand-in            # free: the keyword reader
npm run evaluate -- --run --model=claude-haiku-5-5    # paid: uses ANTHROPIC_API_KEY
```

A paid run stops before it can pass $2, or the amount given with `--max-usd`. Map answers are saved on disk, so every model is given the same roads.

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

openrouteservice has a loop generator. Ours did better in four of the five places, and it can be repaired and steered through chosen points, which stops and changes need.

### Other choices

- **Loops before prose.** The answer is streamed, so the map fills before the comparison is written.
- **A checked template behind Claude.** The app never depends on generated text being right, or being there at all.
- **Metric text, converted in the browser.** Comparisons are written once in km and metres. Switching to miles changes the figures in place, without paying for another answer.
- **Reject first, then score.** A single score would let a beautiful loop with 10 km of main road beat a plain, safe one.
- **No accounts or database in the first version.** Saved rides live in the browser, behind one small interface, so a database can replace it later.
- **Change the rider's own loop.** Starting again after "shorter" would be simpler, but it would throw away the loop they liked.
- **Suggestions that skip Claude.** The common changes are one press away, answer faster and cost nothing to read.
- **An Overpass server that welcomes apps.** The best-known one is for the OpenStreetMap community only. Lanewise uses the one run by the non-profit [Private.coffee](https://overpass.private.coffee/), whose terms allow any project, and sends it at most two requests at a time.
- **TypeScript 6, not 7.** The linter doesn't support version 7 yet.

## Known limitations

- **Road types and stops depend on a free shared map server that is often too busy.** This is the app's weakest point. Loops still appear then, but most of their roads are "not known", and stops can't be added. Saved answers help for places someone has asked about in the past week.
- **No GPX file has been opened in a cycling app yet.** The files do pass a check against the official GPX 1.1 definition, including ones with strange names and no heights.
- **Not every loop can be reshaped.** When yours can't, you get new loops and the app says so.
- **An avoided road can still appear for a short way** next to the start or beside a stop that stands on it.
- **Descriptions are in English only,** and many cafés and viewpoints have none.
- **"Quiet" is an estimate** from the type of road.
- **openrouteservice can't be told to prefer quiet roads.** Busy ones are only blocked after a first try, so places with few alternatives can end up with no loop. Galway is one.
- **Loops are limited to 5 to 100 km.** Beyond that, looking up road types for the whole area gets slow.
- **Seven places is a small test.** Other landscapes will show problems these didn't.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License
- Routes and place search © [openrouteservice](https://openrouteservice.org/) by HeiGIT. Recorded answers in `tests/fixtures` are under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- Place descriptions from [Wikipedia](https://en.wikipedia.org/), under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and [Wikidata](https://www.wikidata.org/), free of rights. Each one shown links to its source
- Map lookups through the Overpass server of [Private.coffee](https://private.coffee/)
- [BRouter](https://brouter.de/) for comparison
- Map tiles by [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/)
- Place names also from [OpenAddresses](https://openaddresses.io/), [GeoNames](https://www.geonames.org/) and [Who's On First](https://whosonfirst.org/)
