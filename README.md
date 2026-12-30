# Lanewise

Lanewise turns a plain-English request, such as _"2 hours, mostly flat, quiet roads, coffee halfway"_, into real bike loops you can ride, shown on a map.

**Try it: [lanewise-eta.vercel.app](https://lanewise-eta.vercel.app).** No account needed.

![The app showing "2 easy hours from Utrecht, flat and quiet": three loops on a map, a comparison table and a climb profile](docs/images/app-desktop.png)

_One of the four saved examples. Its loops came from openrouteservice and OpenStreetMap, and Claude wrote the comparison._

- **Ask in your own words,** and get up to three loops to compare by distance, climbing, riding time and quiet roads.
- **Change a loop by chatting.** "Shorter", "avoid the A366" or "add a castle" bends the loop you have, and you can undo it.
- **Take it with you** as a GPX file for a bike computer or an app, or save it in your browser.
- **Trust what you see.** Claude reads requests and compares loops, but never supplies a fact about a route. Those come from a routing engine and map data, and the app shows its working.

> **Status: online.** The weak spot is the free map data server, which is often too busy. Then stops and some road types are missing, and the app says so. See [Known limitations](#known-limitations).

**Contents:** [Using Lanewise](#using-lanewise) · [How it works](#how-it-works) · [Run it yourself](#run-it-yourself) · [Settings](#settings) · [Usage limits](#usage-limits) · [Putting it online](#putting-it-online) · [Testing](#testing) · [Evaluation](#evaluation) · [Known limitations](#known-limitations) · [Credits](#credits)

| Document                                     | What it is for                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| This page                                    | Using the app, running it, putting it online and testing it               |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it works inside, why it was built that way, and where to make changes |
| [PRODUCT.md](PRODUCT.md)                     | Who it is for, what it promises, and what is out of scope                 |
| [TODO.md](TODO.md)                           | What is left to do                                                        |
| [evals/results](evals/results)               | Every case of the evaluation, for each model                              |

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

On a phone the panel is a sheet with three heights. Drag its handle, or press it. The box for changing a ride appears once the results are in view.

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

## How it works

```mermaid
flowchart LR
  ASK(["Your words"])
  READ["1. Read<br/>words become a plan"]
  LOCATE["2. Locate<br/>find the real start"]
  STOPS["3. Find stops<br/>cafés, castles, views"]
  LOOPS["4. Make loops<br/>try up to 6, keep the best 3"]
  EXPLAIN["5. Explain<br/>compare them in words"]
  SHOW(["Loops on the map"])

  CLAUDE["Claude"]
  MAPS["openrouteservice<br/>and OpenStreetMap"]

  ASK --> READ --> LOCATE --> STOPS --> LOOPS --> EXPLAIN --> SHOW
  LOOPS -->|"shown at once"| SHOW
  CLAUDE -.-> READ
  CLAUDE -.-> EXPLAIN
  MAPS -.-> LOCATE
  MAPS -.-> STOPS
  MAPS -.-> LOOPS
```

1. **Read.** Claude turns the words into a plan with fixed fields. It has no field for coordinates or climbing, so Claude can't invent any.
2. **Locate.** A place search finds the start, and OpenStreetMap says where the town's centre is. If several places fit, you choose.
3. **Find stops.** Real cafés, castles and viewpoints are looked up nearby.
4. **Make loops.** Ordinary code draws up loops, has openrouteservice route them, repairs their flaws, and scores them for traffic, climbing, surface and repeated ground.
5. **Explain.** Claude compares the loops using only the figures it is given. Code then checks every number, name and claim, and shows a plain text instead if anything doesn't match.

The app is one Next.js project: a page, and a server route that streams its progress back. Rides aren't stored on the server. [The architecture document](docs/ARCHITECTURE.md) explains each step in detail.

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

### Commands

| Command                                                     | What it does                                                                                                                                                                |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                               | Runs the app at http://localhost:3000                                                                                                                                       |
| `npm run build`, `npm start`                                | Builds the app for production, and runs that build. Without all the settings of the live app, it only shows the examples                                                    |
| `npm run check`                                             | Every check and test except the browser tests, plus a production build                                                                                                      |
| `npm test`                                                  | Unit and server tests                                                                                                                                                       |
| `npm run test:browser`                                      | Browser tests. Needs Chrome, and `npm run dev` must be stopped first                                                                                                        |
| `npm run test:upstash`                                      | The usage limits again, on your own Upstash database. Free, and its test entries disappear within a minute                                                                  |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | One check at a time                                                                                                                                                         |
| `npm run format`                                            | Fixes formatting                                                                                                                                                            |
| `npm run evaluate`                                          | Shows what the evaluation would cost, and calls nothing. See [Evaluation](#evaluation)                                                                                      |
| `npm run examples`                                          | Rebuilds the example rides, from saved routing answers. Add `-- --live` to fetch missing ones, and `--claude` (paid, about $0.12) to have Claude Opus read and compare them |
| `npm run loops`                                             | Makes loops for five test places and builds a page for judging them, `review/out/index.html`. The first run is slow on purpose, to go easy on shared servers                |
| `npm run loops -- --places=bath,galway`                     | Only some places. `--engine=ors` or `brouter` picks an engine, and `--offline` uses saved answers only                                                                      |

The page from `npm run loops` compares routing engines, marks busy roads and ground covered twice, lists the loops that were left out with the reasons, and records a verdict on each.

### If something doesn't work

| What you see                                           | Likely cause                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| "These settings are missing or not valid: …"           | The setting named there has a value that can't be used. The message never shows the value        |
| "Routes aren't available just now"                     | `ORS_API_KEY` is missing or wrong, or openrouteservice is down                                   |
| "New rides are switched off right now"                 | Usage can't be counted. In production, check both `UPSTASH_…` settings and `VISITOR_HASH_SECRET` |
| "Your request couldn't be read just now"               | Claude can't be reached. In production, check `ANTHROPIC_API_KEY`                                |
| Roads "not known", or stops that couldn't be looked up | The free map data server is busy. Try again in a minute                                          |
| The browser tests don't start                          | `npm run dev` is still running. Next.js runs one at a time                                       |

## Settings

They go in `.env.local`, which Git ignores, or in the host's own settings. [`.env.example`](.env.example) lists them all.

| Setting                                                      | Needed for                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `ORS_API_KEY`                                                | openrouteservice routes and place search. Always needed                                                 |
| `ANTHROPIC_API_KEY`                                          | Reading requests and writing comparisons. Without it, production refuses to plan                        |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`         | Counting usage and sharing saved answers in the live app. Without them, development does both in memory |
| `VISITOR_HASH_SECRET`                                        | Telling visitors apart in the live app. Any random text of 32 characters or more                        |
| `CLAUDE_MODEL`                                               | Another Claude model than `claude-haiku-5-5`: `claude-sonnet-5-6` or `claude-opus-5-6`. Optional        |
| `ASSISTANT`                                                  | Set to `stand-in` to use the keyword reader even when there is a Claude key. Optional                   |
| `CONTACT`                                                    | A public address that Wikipedia and OpenStreetMap can use to reach you. Optional                        |
| `ROUTING_URL`, `GEOCODING_URL`, `ROADS_URL`, `WIKIMEDIA_URL` | Using your own servers for these services. Optional                                                     |
| `LIMIT_…`                                                    | Changing a [usage limit](#usage-limits). Optional                                                       |

**Before choosing a bigger model,** raise `LIMIT_CLAUDE_USD_PER_DAY` along with it. $0.50 covers about 600 requests a day with Haiku 5.5, and only about 16 with Opus 5.6. Opus also requires Anthropic to keep requests for 30 days. [Evaluation](#evaluation) shows what the choice costs in quality.

## Usage limits

Every limit is checked on the server before the call it protects. When one is reached, the app says which and when to come back. The examples and saved rides keep working.

| Limit                            | Starting value              | Setting                                                              |
| -------------------------------- | --------------------------- | -------------------------------------------------------------------- |
| Message length                   | 500 characters              | `LIMIT_MESSAGE_CHARS`                                                |
| Requests per visitor             | 5 a minute, 20 a day        | `LIMIT_VISITOR_PER_MINUTE`, `LIMIT_VISITOR_PER_DAY`                  |
| Claude calls per request         | 2, plus 1 retry             | `LIMIT_CLAUDE_CALLS_PER_REQUEST`, `LIMIT_CLAUDE_RETRIES_PER_REQUEST` |
| Claude budget for the whole app  | $0.50 a day                 | `LIMIT_CLAUDE_USD_PER_DAY`                                           |
| Routes per request               | 6                           | `LIMIT_ROUTES_PER_REQUEST`                                           |
| Routes for the whole app         | 1,600 a day and 32 a minute | `LIMIT_ROUTES_PER_DAY`, `LIMIT_ROUTES_PER_MINUTE`                    |
| Water lookups for the whole app  | 1,600 a day and 80 a minute | `LIMIT_SNAPS_PER_DAY`, `LIMIT_SNAPS_PER_MINUTE`                      |
| Place searches for the whole app | 2,400 a day and 80 a minute | `LIMIT_GEOCODES_PER_DAY`, `LIMIT_GEOCODES_PER_MINUTE`                |

The last three are 80% of openrouteservice's free plan. [How the limits hold](docs/ARCHITECTURE.md#usage-limits) when many people ask at once is in the architecture document.

## Putting it online

The app is set up for [Vercel](https://vercel.com) with an [Upstash](https://upstash.com) Redis database, and both have a free plan. Vercel's is for non-commercial use only.

1. In Upstash, create a Redis database.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Under **Environment Variables**, add `ORS_API_KEY`, `ANTHROPIC_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `VISITOR_HASH_SECRET`. Pasting the lines of `.env.local` into the first field adds them all.
4. Press **Deploy**.

After that, every push to `main` goes live by itself. Vercel doesn't wait for the checks on GitHub, so run `npm run check` and `npm run test:browser` first.

[`vercel.json`](vercel.json) runs the server part in Ohio (`cle1`), next to the database. If yours is elsewhere, change it to match, because every paid call checks the limits first.

Without a database, a visitor secret or a Claude key, the live app shows its examples and refuses to plan. That is on purpose.

**Watching it.** Each request that gets past the visitor limits writes one line to Vercel's log, with its result, time, number of loops and Claude's cost. It never holds the visitor's words, places or address.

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

`npm run test:browser` drives the real app in Chrome at desktop and phone sizes, against fake services on the same computer. It covers a first visit, a request through to loops, changing them with words and buttons, undo, the GPX download, avoiding a road, saved rides, a reload, the place question, miles and speed, a reached limit, a wrong address, the phone sheet, a change box that stays steady while you type or scroll, seven window sizes from a small phone to a wide desktop, and an automatic WCAG AA scan of the main states. That scan can't find every accessibility problem.

GitHub Actions runs every check, both sets of tests and a production build on each push, without any keys. There the limit tests also run against a real Redis server. `npm run test:upstash` runs them on the hosted database the live app uses.

## Evaluation

The tests above check the code. The evaluation asks something else: how well are people's words understood, and what does that cost? It has 20 requests and 8 changes. Some are plain. Others are vague, contradictory, impossible, in German or French, not about cycling at all, or try to override the instructions.

Each one runs through the same code as a visitor's request, on real roads, and is scored on:

- **Understanding:** every point the message makes, such as the place, the length in the rider's own unit, a café halfway, or a wish that has to be admitted as impossible.
- **Loops:** how far they are from the distance asked for, and whether they pass the stops asked for.
- **Invented facts:** how many of Claude's texts the fact check turned down. Every text is also saved in a report for a person to read, because the check can't prove that a text is right.
- **Speed and cost** of each call.

The app uses Haiku. It is a demonstration, and Haiku costs about a fortieth of what Opus does while understanding nearly as much. The comparisons in the four saved examples were written by Opus. It writes wrong comparisons more often, and the fact check is there to stop them.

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
