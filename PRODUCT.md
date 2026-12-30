# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Set by the brief: Next.js (App Router), strict TypeScript, MapLibre GL with OpenFreeMap tiles, hosted on Vercel.

## Users

- **Riders planning their own ride.** At home the evening before, or on a phone just before setting off. They know roughly what they want ("2 hours, mostly flat, quiet roads") and want a loop worth riding without drawing it by hand. The owner is the first of them.
- **Recruiters and engineers looking at a portfolio project.** At a desk, giving it about a minute. They need to see what it does, and that the AI is used carefully.

When the two conflict, a few features that work very well win over many that half work.

## Product Purpose

Lanewise turns a plain-English ride request into two or three real bike loops on a map, compares them honestly, and lets the rider refine them by chatting. Success: a new visitor goes from a request to a downloaded GPX file without help.

## Positioning

Claude never supplies a geographic fact. It reads the request and explains the results. A routing engine, map data and ordinary code produce every route, distance, climb and road type, and the app shows that working.

## Operating Context

- Rides start and end at the same place. Any place in the world with roads can be the start.
- The finished route goes to a bike computer or an app such as Komoot as a GPX file. Lanewise plans; it doesn't navigate.
- Riders think in distance or time, hills, traffic and surface, and in places to stop.

## Capabilities and Constraints

- Loops from 5 to 100 km. The upper limit must be explained in the interface.
- A request takes several seconds, because it makes real routing calls. Progress shown must be real.
- "Quiet" is estimated from road types, never measured traffic. It is always labelled as an estimate.
- Sometimes no good loop exists. The app says so, and may offer near misses labelled as such.
- No accounts. Saved routes stay in the browser.
- Usage limits apply per visitor and to the whole app. When one is reached, examples and saved routes still work.
- Attribution must be visible: © OpenStreetMap contributors, openrouteservice by HeiGIT, OpenFreeMap.
- Kilometres by default, with a miles option.
- Out of scope: social features, turn-by-turn navigation, native apps, Strava.

## Brand Commitments

- Name: Lanewise. No logo exists yet.
- Clean, modern, intuitive and friendly. Clarity comes before visual drama.
- Plain language, short sentences, honest about what is estimated or missing.
- Never: purple gradients, sparkle icons, cards inside cards.

## Evidence on Hand

- The live app, at [lanewise-eta.vercel.app](https://lanewise-eta.vercel.app).
- Real generated loops for Bath, Utrecht, Girona and Boulder, in `public/examples`.
- A measured evaluation of how well requests are understood, in `evals/results`.
- No testimonials, user numbers or press. Don't invent any.

## Product Principles

1. The map is the centre of the app.
2. Say what is known, what is estimated and what couldn't be met.
3. Show real steps and real data, not a performance of intelligence.
4. A first-time visitor should know what to do without instructions.
5. Every fact on screen can be traced to route or place data.

## Accessibility & Inclusion

WCAG AA contrast, full keyboard use, reduced motion respected, and a text equivalent for key map information. Routes must be distinguishable by more than colour.
