# Architecture

How Lanewise works inside, for anyone about to read or change the code. The [README](../README.md) covers what the app does, how to run it and how it is tested.

**Contents:** [The main rule](#the-main-rule) · [The system](#the-system) · [Life of a request](#life-of-a-request) · [Code map](#code-map) · [Step 1: read](#step-1-read-the-words) · [Step 2: locate](#step-2-find-the-start) · [Step 3: stops](#step-3-find-stops) · [Step 4: loops](#step-4-make-and-judge-loops) · [Step 5: explain](#step-5-explain) · [Changing a ride](#changing-a-ride) · [The browser](#the-browser) · [Where data lives](#where-data-lives) · [Usage limits](#usage-limits) · [When something fails](#when-something-fails) · [Privacy and security](#privacy-and-security) · [Key decisions](#key-decisions) · [Where to make a change](#where-to-make-a-change)

## The main rule

**Claude never supplies a geographic fact.** It turns a request into a structured plan, and later explains results using data it is given. Coordinates, distances, climbing, road names and places only ever come from a routing engine, map data or ordinary code.

The code enforces this in two places. The plan format has no field for coordinates or climbing, and rejects any that are added. And every text Claude writes is checked against the facts before anyone sees it.

## The system

Lanewise is one Next.js app. The page is built ahead of time, with the first example inside it. The only thing that runs on demand is one server route, `POST /api/plan`.

```mermaid
flowchart TB
  subgraph browser["Browser"]
    UI["Screen and its state<br/>src/ui"]
    GPX["GPX file<br/>src/gpx.ts"]
    SAVED[("Saved rides<br/>src/saved")]
  end

  subgraph server["Server, on Vercel"]
    API["Request handling<br/>src/app/api/plan, src/server"]
    RUN["Planning steps<br/>src/plan"]
    AI["Claude, and the check on its text<br/>src/assistant"]
    GEO["Place search<br/>src/geocoding"]
    STOPS["Stops and their texts<br/>src/places"]
    LOOPS["Loop generator<br/>src/loops"]
    ROUTING["Routing engine<br/>src/routing"]
    ROADS["Road types<br/>src/roads"]
    CACHE["Saved answers<br/>src/cache"]
    LIMITS["Usage limits<br/>src/limits"]
  end

  subgraph outside["Outside services"]
    CLAUDE(["Claude API"])
    ORS(["openrouteservice<br/>routes and place search"])
    OVERPASS(["Overpass<br/>OpenStreetMap data"])
    WIKI(["Wikidata and Wikipedia"])
    REDIS[("Upstash Redis")]
  end

  FILES[("Example rides<br/>public/examples")]
  TILES(["OpenFreeMap<br/>map tiles"])

  UI -->|"request"| API
  API -->|"one event per line"| UI
  UI --> GPX
  UI --> SAVED
  UI --> FILES
  UI --> TILES

  API --> RUN
  API --> LIMITS
  RUN --> AI
  RUN --> GEO
  RUN --> STOPS
  RUN --> LOOPS
  RUN --> CACHE
  LOOPS --> ROUTING
  LOOPS --> ROADS

  AI --> CLAUDE
  ROUTING --> ORS
  GEO --> ORS
  GEO --> OVERPASS
  ROADS --> OVERPASS
  STOPS --> OVERPASS
  STOPS --> WIKI
  LIMITS --> REDIS
  CACHE --> REDIS
```

Two parts of the server touch more than the arrows show, to keep the picture readable:

- **Usage limits** are checked before every call to Claude and openrouteservice.
- **Saved answers** sit in front of openrouteservice, Overpass, Wikidata and Wikipedia, so a question already answered isn't sent again. Only Claude's answers and the check for water are never saved.

The server keeps nothing about a visitor's ride between requests. Whatever the next request needs, the browser sends back.

## Life of a request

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
  S->>D: 3 and 4. Find stops, and make up to six loops
  D-->>S: Places, routes and road types
  S-->>B: Comparing loops: 3 of up to 6 tried
  Note over S: Score them, keep the best that differ
  S-->>B: The loops, already on the map
  S->>D: Short texts about the places on the way
  S->>C: 5. Compare the loops, using only these facts
  C-->>S: Text
  Note over S: Check every figure, name and claim
  S-->>B: The comparison
```

### Before planning starts

[`src/server/plan-handler.ts`](../src/server/plan-handler.ts) turns a request away before anything is paid for:

| Check                                                         | Otherwise                                 |
| ------------------------------------------------------------- | ----------------------------------------- |
| It comes from the app's own page                              | 403                                       |
| It is under 60 kB and fits the `PlanRequest` format exactly   | 400                                       |
| It has a message                                              | 400                                       |
| A visitor secret is set and usage can be counted              | 503                                       |
| The visitor is within their limits for the minute and the day | 429, with a `Retry-After` header if known |

### What the browser sends

`PlanRequest`, in [`src/plan/run.ts`](../src/plan/run.ts):

| Field       | What it holds                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `message`   | The visitor's words                                                                             |
| `mapCentre` | The middle of the map, or null when it is zoomed out too far to mean a place                    |
| `speedKmh`  | The rider's own speed, or null for the usual one for their bike                                 |
| `carryOn`   | A plan that was already read, after picking a place or changing the speed. Skips reading        |
| `refine`    | The ride being changed, and a ready-made change if a button was pressed. Null for a new request |

### What comes back

The answer is a stream with one JSON event on each line, so progress and loops appear as soon as they exist. The formats are in [`src/plan/result.ts`](../src/plan/result.ts).

| Event          | Meaning                                                                           |
| -------------- | --------------------------------------------------------------------------------- |
| `step`         | Real progress, such as "Comparing loops: 3 of up to 6 tried"                      |
| `read`         | The request, understood as a plan                                                 |
| `choose-place` | Several places fit, or none quite does. The stream ends and the visitor picks one |
| `choose-road`  | They want a road avoided and it isn't clear which. The stream ends here too       |
| `ride`         | The loops, with every figure worked out by code                                   |
| `about`        | Short sourced texts about the places on the loops                                 |
| `explained`    | The comparison, from Claude or from the plain template                            |
| `problem`      | Planning stopped. It has a title and advice for the visitor                       |

A stream without a `ride`, a `problem` or a question was cut short, and the browser says that the connection dropped. If the visitor leaves, the work stops.

## Code map

| Folder              | What is in it                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `src/app`           | The page and the server route                                                                 |
| `src/ui`            | The screen: request box, map, comparison, changes, climb profile, planning panel              |
| `src/server`        | Settings, request handling, visitor codes and the log. Never sent to browsers                 |
| `src/plan`          | The plan and change formats, the planning steps, and every message for when things fail       |
| `src/assistant`     | Claude: prompts, prices, calls, the check on its text, and the plain template used without it |
| `src/geocoding`     | Place search, deciding which place was meant, and town centres                                |
| `src/places`        | Finding real places and their descriptions                                                    |
| `src/loops`         | Designing, trimming, measuring, scoring and choosing loops                                    |
| `src/routing`       | The routing interface, its two engines, and the wrapper for limits                            |
| `src/roads`         | Real road types from OpenStreetMap                                                            |
| `src/limits`        | Limits, their settings, and the two stores                                                    |
| `src/cache`         | Saved answers                                                                                 |
| `src/saved`         | Rides kept in the browser                                                                     |
| `src/geo`           | Distances, headings and projections                                                           |
| `src/examples`      | The list of example rides. The rides themselves are in `public/examples`                      |
| `scripts`, `review` | The example builder, the evaluation, the loop script and the review page                      |
| `evals`             | The evaluation's cases, scoring and results                                                   |
| `tests`, `e2e`      | Unit and server tests, and browser tests with their fake services                             |

**Built with** Next.js 16 (App Router), React 19, strict TypeScript, Zod, MapLibre GL with OpenFreeMap tiles, the official Anthropic SDK, Upstash Redis, Vitest and Playwright.

### Outside services sit behind small interfaces

The rest of the code only knows the interface, so a service can be swapped, and tests can use a fake.

| Interface         | Job                                              | Implementations                                |
| ----------------- | ------------------------------------------------ | ---------------------------------------------- |
| `Assistant`       | Read requests and changes, and compare loops     | Claude, or a keyword reader for development    |
| `Geocoder`        | Find real places by name                         | openrouteservice                               |
| `TownCentres`     | Find where a town's centre is                    | Overpass                                       |
| `PlaceFinder`     | Find cafés, castles, viewpoints and so on        | Overpass                                       |
| `PlaceGuide`      | Short texts about places, with their source      | Wikidata and Wikipedia                         |
| `RoutingProvider` | Route through points, and check for roads nearby | openrouteservice. BRouter in `npm run loops`   |
| `RoadSource`      | Look up the real type of the bigger roads nearby | Overpass                                       |
| `LimitStore`      | Check and count usage in a single step           | Redis for the live app, memory for development |
| `SharedText`      | Keep saved answers for every copy of the app     | Redis                                          |
| `SavedRides`      | List, save, rename and delete rides              | The browser's own storage                      |

[`src/server/parts.ts`](../src/server/parts.ts) is the one place where the live app chooses its implementations, once, from the environment. The scripts put together their own.

A routing engine is extended by wrapping it. `withRoadTypes` adds real road types and `withLimits` counts every call before it is made. The loop generator can't tell the difference.

A route has the same shape whichever engine made it: a list of points with heights, and for each step between two points its road type, surface, name, and whether it can be ridden.

## Step 1: read the words

Claude gets the visitor's words and fills in a fixed form, `RidePlan` in [`src/plan/plan.ts`](../src/plan/plan.ts): place, distance or time, bike, hills, quiet roads, direction, stops, things to avoid, wishes no field can hold, and what it had to assume. The API is told to answer only in that format, and the answer is checked again with Zod. The words are sent as data, separate from the instructions.

Code does the arithmetic. "Two hours" stays two hours in the plan, and becomes a distance from the rider's speed. Loops are limited to 5 to 100 km.

**The model** is Claude Haiku 5.5, unless `CLAUDE_MODEL` names another. Only models with a known price can be used, because the daily budget couldn't be kept otherwise. Each request may make two Claude calls, plus one retry shared between them.

**Without a key,** development uses a simple keyword reader instead. Production refuses to plan, unless `ASSISTANT=stand-in` asks for the reader on purpose.

**Refusals aren't passed to another model.** The API can retry a refused request on a second model by itself. That is left off, because those extra calls would get around the limit on calls per request.

## Step 2: find the start

The search service reports full confidence even in poor matches. Asked for "the Lake District", it answered "The Valley, Anguilla". So [`src/geocoding/resolve.ts`](../src/geocoding/resolve.ts) decides for itself:

1. Keep only answers that contain the words asked for, ignoring accents and capitals.
2. Join answers within 25 km of each other, because a town is often listed again as a district.
3. If one place is left, use it. If several share the name but only one is within 150 km of the map being shown, use that one.
4. Otherwise ask, offering up to five real places. Nothing is guessed.

**Then it finds the centre.** The search answers with the middle of the whole municipality. For Freiburg that is 6 km from the city, in the Black Forest. OpenStreetMap marks town centres, so a second lookup moves the start there. In a check of ten towns, the search was between 0.3 and 6 km off wherever a centre was marked. If the lookup fails, the search result is used.

With no town named, the ride starts from the middle of the map. If the map is zoomed out too far to mean a place, the app asks for a town.

## Step 3: find stops

One Overpass lookup covers the area a loop of this length can reach. It asks for the kinds of stop wanted, plus castles, historic sites and viewpoints. The loop is then built through the real places it finds.

A routing engine's own loops can't pass a chosen place, so the circle that steers each loop is drawn through the start and the stop. "Halfway" decides where on the circle the stop goes. If no loop of that length can reach a stop, it is left out and the app says so.

Up to three sights that a loop happens to pass within 250 m are listed too.

## Step 4: make and judge loops

Routing engines are good at getting from A to B. A pleasant loop back to the start is a different problem, and most of the work here goes into it. The code is in [`src/loops/generate.ts`](../src/loops/generate.ts).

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

1. **Rule out water.** For up to 12 loops, one lookup checks that every point would have a road within 1 km.
2. **Place a ring.** Each loop is steered through three points on a circle that passes through the start. The circle is drawn smaller than the distance asked for, because roads wind: finished loops come out about 16% longer than their circle.
3. **Route through it,** in up to three directions as far apart as the land allows.
4. **Fill in road types.** openrouteservice reports a busy B-road and a farm lane as the same thing. Each stretch is matched to the real road underneath it, within 9 metres and pointing the same way, so a main road that is only crossed doesn't count.
5. **Cut dead ends.** When a circle point lands up a dead-end lane, the route goes in and comes back out. Both ends meet at one junction, so that part can be removed without another call.
6. **Use what was learned.** Each loop from the first wave gets one follow-up. The first row that fits decides:

   | If the loop                                  | Then                                                                               |
   | -------------------------------------------- | ---------------------------------------------------------------------------------- |
   | Still uses a road it should avoid            | Ask again with more of that road blocked                                           |
   | Has narrow detours or footpaths              | Ask again, passing through its good parts only                                     |
   | Is only let down by busy roads               | Ask again with small blocks along those roads, spaced so they can still be crossed |
   | Is good but the wrong length                 | Ask again with the circle resized                                                  |
   | Has any other problem, or its routing failed | Try a new direction, next to whichever worked best                                 |

7. **Judge and choose,** as described below.

This uses at most six routing calls, plus the lookup in step 1.

### How loops are judged

The code is in [`src/loops/score.ts`](../src/loops/score.ts). A loop must first pass every rule here. If it only just misses the ones marked "near miss", it can still be offered, labelled with what falls short.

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

A loop that doesn't reach a stop it was built for, or still uses a road to avoid, is a near miss as well. The way in and out of a stop isn't held against a loop, unless it is very long.

Each loop also starts with 100 points and loses some for each weakness. The most it can lose is 40 for traffic (24 if quiet roads weren't asked for), 30 for repeated ground, 30 for climbing that doesn't suit the request, 30 for surface, 25 for distance, 22 for narrow detours, 18 for walking, 12 for fiddly turns and 8 for a squashed shape. Scores only compare loops for the same request.

**Choosing.** The best loops are kept, up to three. One that shares more than half its route with a better one is skipped, and so is one with fewer than 35 points when there is something better. If none passes, up to two near misses are offered. If there are none of those either, the answer is that nothing good was found.

**How "quiet" is estimated.** It comes from the type of road, never from measured traffic.

| Counted as       | Roads                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| **Quiet**        | Lanes, residential streets, cycle paths, tracks, and any road with its own separate cycle track |
| **Some traffic** | Tertiary roads, and secondary roads with a painted cycle lane                                   |
| **Busy**         | Other secondary roads, and all primary and trunk roads                                          |
| **Not known**    | Roads the engine can't tell apart, when the road type lookup has failed                         |

**How climbing is measured.** Height data wobbles by a few metres, which would make a flat ride look hilly. A rise only counts once it passes 5 metres. The steepest climb is averaged over 300 metres, so one bad reading can't decide it.

## Step 5: explain

The loops are sent before the comparison is written, so nobody waits for prose to see a map.

**Describing the stops.** Wikidata gives one line for every place in a single call, and says which Wikipedia article belongs to it. Up to four articles are then read, stops the rider asked for first. This waits six seconds at most. The texts are shown as they came, shortened, with a link to the source.

**Comparing the loops.** Claude gets a short list of facts, already written out as text, such as "42.9 km" and "13% at 23.6 km". It is told to use nothing else. Code also decides who is quietest, shortest and so on, and only when the gap is big enough to notice.

**Checking the text.** Before anyone sees it, [`src/assistant/check.ts`](../src/assistant/check.ts) turns it down if it:

- has a figure that isn't in the facts for that loop. Rounding to a whole number is allowed, and so is "over 400 m" for 431 m
- names a road or place that isn't in the facts
- ranks loops wrongly, such as calling one the quietest, or the one with the most climbing, when another is
- says that nothing matched the request when something did. If nothing did, code adds that sentence itself
- uses a word from the code, such as a field name
- says they asked for a distance when they gave a time
- claims something the data can't show, such as good views, safety or an open café

A failed check, a refusal, cut-off text or a timeout all lead to the same result: a plain template fills in the comparison from the same facts, and the planning panel says why. Good text is sometimes turned down too. That is the cheaper mistake.

## Changing a ride

The code is in [`src/plan/change.ts`](../src/plan/change.ts), [`src/plan/designs.ts`](../src/plan/designs.ts) and [`src/loops/design.ts`](../src/loops/design.ts). A change runs through the same steps as a new request, with these differences.

1. **The browser sends the ride back.** It sends the plan and a compact outline of the loops, and all of it is checked like any other input.
2. **Claude reads only the new message,** with the current plan and a short summary of the loops, never the earlier conversation. So the tenth change costs no more than the first. Its form, `RideChange`, has choices such as "shorter, by some", never an amount in metres. It can also answer that this is a new ride, or that nothing here asks for a change. The suggestion buttons send a ready-made change, so they skip this call.
3. **An unclear road is asked about.** If Claude isn't sure which road is meant, or picks one that nobody named when others fit too, the rider chooses from the roads on their loop.
4. **Code works the change into the plan.** "Shorter" means 25% shorter than the loop you're looking at, "a little shorter" 12% and "a lot" 45%.
5. **The rider's own loop comes first.** Points along it are kept, so whatever they didn't ask to change mostly stays. A shorter loop follows theirs out and home again, with a cut across in between. A longer one has its far side pushed further away. For a stop, the loop goes out of its way to pass the place. Points on a road to avoid are dropped.
6. **New loops are tried beside it,** in case theirs can't be changed that way. The limit of six routing calls still applies.
7. **The change must have happened.** A loop counts as a near miss if it isn't shorter after "shorter", isn't flatter after "flatter", or still uses the avoided road for more than 250 m. Passing right by the start or a chosen stop is allowed.
8. **Their own loop is listed first** if it passes. If it doesn't, the app says so.

**Avoiding a road.** The name is matched to the roads of the loop. Small blocks, 12 m in radius, go where the loop used it and along the rest of the road where OpenStreetMap knows it. They leave gaps, so the road can still be crossed. The brief for this app allows one large avoided area. Many small ones work with the same service, and leave the lanes around the road open.

**When it can't be done,** such as a castle with none in reach, nothing is changed. Half a change would be worse than none.

## The browser

**State.** [`src/ui/use-planner.ts`](../src/ui/use-planner.ts) holds everything about planning in one reducer: what is shown, earlier results for undo, the request in progress, a problem, or a question for the rider. Events from the server go straight into it. A new request cancels the one before, so only the latest can change the screen.

**What is shared with the server.** The browser uses the same formats, arithmetic and plain template as the server. It never loads Zod, because formats are imported as types only. Code that needs Zod is kept in separate files, which is why `from.ts` is apart from `change.ts`.

**The map.** [`src/ui/map.tsx`](../src/ui/map.tsx) makes one MapLibre map and updates it from then on. The library loads after the page, so the comparison is there first. The loops are drawn below the map's own labels, and every fact on the map is also in the comparison or the climb profile.

**The phone sheet.** On a phone the panel becomes a sheet over the map, at 20%, 56% or 94% of the height. Tapping the request box opens it fully. The rules are in [`src/ui/media.ts`](../src/ui/media.ts) and repeated in the stylesheets, so change both together.

**The change box and its flicker.** On a phone, the box for changing a ride waits until the results have come up past the middle of the sheet. That test must measure something the box itself can't resize. It once measured the scrolling area, which shrinks when the box appears. On screens about 600 to 700 px tall, the box then hid itself, appeared again, and flickered about 60 times a second. It now measures the whole sheet, and a browser test guards against the loop coming back.

**Files and saved rides.** The GPX file is made in the browser from the loop on screen, so it uses no quota. Saved rides sit behind the `SavedRides` interface, so a database with a login could replace the browser's storage later.

## Where data lives

| Data                                          | Where                                     | How long                    |
| --------------------------------------------- | ----------------------------------------- | --------------------------- |
| Earlier results, for undo                     | The page's memory                         | Until a reload, 20 at most  |
| The ride on screen                            | The browser's session storage             | As long as the tab          |
| Saved rides                                   | The browser's local storage               | Until deleted               |
| Example rides                                 | Files in `public/examples`                | Until rebuilt               |
| Place matches, town centres, big roads, texts | Memory of each copy of the app, and Redis | A week                      |
| Places to stop                                | Memory of each copy of the app, and Redis | A day                       |
| Routes, and roads ready for matching          | Memory of each copy of the app            | A day                       |
| Usage counters                                | Redis, or memory in development           | A minute, a day or two days |
| One line about each request                   | Vercel's log                              | As long as Vercel keeps it  |

- **Answers in Redis are compressed,** and checked like anything else from outside when they are read. Their keys are codes, because a key can hold a place name that someone typed.
- **Map areas come in a few sizes.** Rides of 32 and 33 km from the same place then share one saved answer, and a shorter version of a ride uses the area that was looked up for it.
- **Saved answers can't crowd out the counters.** Both live in the same small database, so only 25 MB may be added a day. That keeps it below its limit, and the counters working.

## Usage limits

Each request spends real money, so every limit is checked on the server before the call it protects. The values are in the [README](../README.md#usage-limits), and the code is in [`src/limits`](../src/limits).

- **Simultaneous requests can't overspend.** Before a Claude call, the most it could cost is reserved. Checking and counting happen in one script inside Redis, which finishes before anything else starts, so two requests can't both take the last of the budget. Afterwards the reservation is corrected to the real cost.
- **If usage can't be counted, nothing paid runs.** That covers a store that is down and one that was never set up.
- **Bursts can't slip through.** Per-minute limits count the last 60 seconds at every moment, not each clock minute.
- **Retries count.** The Anthropic library's own retries are switched off, so every call passes through the limits.
- **Costs are never guessed low.** A reservation counts each byte of text as a whole token. If a call times out, its full reservation stays spent, because it may still be billed.
- **Saved answers are free.** They sit in front of the limits, so only calls that really go out are counted.
- **Nonsense settings stop the app.** A limit set to "unlimited" or a negative number is an error, not ignored.

Overpass has no counted limit. Instead, each copy of the app sends it at most two requests at a time, and the rest wait their turn.

## When something fails

| Problem                                     | What happens                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| One routing call fails                      | The other loops continue                                                                                              |
| Every routing call fails                    | A clear error, kept separate from "there are no roads here"                                                           |
| The routing quota runs out partway          | No more calls are made, and the loops found so far are used                                                           |
| Overpass is busy                            | It is asked once more after the ten seconds it asks for, if there is time                                             |
| Overpass is down or gives half an answer    | Loops are still made, with their vague roads marked as unknown and given no credit for being quiet                    |
| The water lookup fails                      | All directions are tried                                                                                              |
| The usage store is down                     | Paid calls are refused                                                                                                |
| Saved answers can't be read                 | The real service is asked, after two seconds at most                                                                  |
| Claude can't be reached                     | The visitor is told, and the examples still work                                                                      |
| Claude's comparison fails its check         | A plain template is used instead                                                                                      |
| Places can't be looked up                   | A new ride goes ahead and says the stops are missing. A change to a ride with stops is not made, and the ride is kept |
| Wikipedia or Wikidata is down               | Stops are shown without a description                                                                                 |
| The browser's storage is full or blocked    | The app says the ride couldn't be saved, and the GPX download still works                                             |
| The connection drops after the loops arrive | The loops stay, and the browser fills in the plain comparison                                                         |
| The map can't load                          | The comparison and climb profile still work                                                                           |
| The page itself breaks                      | A short apology with a "Start again" button. Saved rides are kept                                                     |
| A service answers in an unexpected shape    | It is rejected. Every answer is checked before use                                                                    |

**Longest waits.** Each outside call has its own time limit, so one slow service can't hold a request for ever.

| Waiting for                             | At most |
| --------------------------------------- | ------- |
| The whole request, set for Vercel       | 120 s   |
| One route                               | 30 s    |
| One Claude call                         | 25 s    |
| Road types or places, queueing included | 25 s    |
| Place search                            | 10 s    |
| A town's centre                         | 6 s     |
| One Wikidata or Wikipedia answer        | 5 s     |
| A saved answer in Redis                 | 2 s     |

## Privacy and security

- **Keys** are only used on the server. They are never committed or sent to a browser. Error messages name a faulty setting but never print its value.
- **Visitors** are told apart by a code made from their address, a secret and the date. Without the secret it can't be traced back to an address, and it changes daily. Addresses aren't stored.
- **Text from outside is data.** What visitors, OpenStreetMap, Wikipedia and Wikidata write is never passed to Claude as instructions. Anyone can edit Wikipedia, so Claude's answer is checked in code whatever it has read.
- **Saved rides** stay in the visitor's browser.
- **Saved answers** are shared between visitors, but not who asked.
- **The log** has one line for each request that gets past the visitor limits, with its result, time, tokens and cost. It has no field for the visitor's words, location or address, and a test checks that none of them appear.
- **The server route** only answers the app's own page, so another website can't spend its budget.
- **The page** may only load its own files and the map tiles. A content security policy in [`next.config.ts`](../next.config.ts) blocks everything else, and other sites can't show the app inside a frame.
- **Personal sign-ins are ignored.** The app only uses the Claude key it is given, whatever else is on the computer it runs on.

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

![The review page: three loops around Bath on a map, with their scores, a climb profile and the engines to compare](images/bath-loops.png)

_The page behind this comparison. `npm run loops` rebuilds it._

### Our own loops instead of the engine's

openrouteservice has a loop generator. Ours did better in four of the five places, and it can be repaired and steered through chosen points, which stops and changes need.

### Other choices

- **Loops before prose.** The answer is streamed, so the map fills before the comparison is written.
- **A checked template behind Claude.** The app never depends on generated text being right, or being there at all.
- **Metric text, converted in the browser.** Comparisons are written once in km and metres. Switching to miles changes the figures in place, without paying for another answer.
- **Reject first, then score.** A single score would let a beautiful loop with 10 km of main road beat a plain, safe one.
- **No accounts or database in the first version.** Saved rides live in the browser, behind one small interface.
- **Change the rider's own loop.** Starting again after "shorter" would be simpler, but it would throw away the loop they liked.
- **Suggestions that skip Claude.** The common changes are one press away, answer faster and cost nothing to read.
- **An Overpass server that welcomes apps.** The best-known one is for the OpenStreetMap community only. Lanewise uses the one run by the non-profit [Private.coffee](https://overpass.private.coffee/), whose terms allow any project.
- **TypeScript 6, not 7.** The linter doesn't support version 7 yet.

## Where to make a change

| To change                          | Start in                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What makes a good loop             | `src/loops/score.ts`. Then `npm run loops -- --offline` shows the effect on the test places, using saved answers                                                                  |
| How loops are drawn up             | `src/loops/design.ts` for their shape, `src/loops/generate.ts` for what is tried and repaired                                                                                     |
| What Claude is told                | `src/assistant/prompts.ts`. Run the [evaluation](../README.md#evaluation) before and after                                                                                        |
| What Claude may say                | `src/assistant/facts.ts` for what it is given, `src/assistant/check.ts` for what is turned down                                                                                   |
| What can be asked for              | `RidePlan` and `RideChange` in `src/plan`, then the prompts and `src/plan/make.ts`                                                                                                |
| The kinds of stop                  | `STOP_KINDS` in `src/plan/plan.ts`. The type checker then points to the missing words and icon. The lookup in `src/places/osm.ts`, the prompts and the keyword reader are by hand |
| A service, such as another engine  | Write an adapter for its interface, and choose it in `src/server/parts.ts`                                                                                                        |
| A limit or its starting value      | `src/limits/config.ts`, `.env.example` and the table in the README. A test in `tests/limits.test.ts` checks the values                                                            |
| The shape of a saved answer        | Its schema and its name in `src/server/parts.ts`. A new name, such as `roads-2`, leaves the old answers behind                                                                    |
| The shape of a saved ride          | `src/saved`. Raise `VERSION`, or old rides may be misread. Rebuild the examples too, because they have the same shape                                                             |
| A message for when something fails | `src/plan/problems.ts`                                                                                                                                                            |
