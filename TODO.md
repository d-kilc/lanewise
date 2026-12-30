# To do

## Needed from the project owner

Never paste keys into a chat or commit them. They go in `.env.local`, which Git ignores, and in Vercel's own settings.

- [x] **Claude key**
- [x] **Upstash database**
- [x] **Vercel account**
- [x] **Put it online**, at [lanewise-eta.vercel.app](https://lanewise-eta.vercel.app)
- [x] **Monthly spend limit**, set under [Spend limits](https://platform.claude.com/spending/spend-limits) in the Claude Console
- [x] **Claude model:** Haiku 5.5, chosen for its cost. To switch, set `CLAUDE_MODEL`.
- [ ] **Decide on map data.** The free server is often too busy. A private copy of the world map would cost a few dollars a month.
- [ ] **Try a GPX file.** Download one from the app and open it in Komoot, Garmin Connect or your bike computer.
- [ ] **A public contact (optional).** Wikipedia and the map data server ask apps to say who runs them. If you're happy to share an address or web page with them, save it as `CONTACT`. Until then the app only gives a generic name.

## Once it is online

- [ ] Check the whole path on a computer and a phone: request, change, stop, GPX
- [x] Check that the limits hold there
- [ ] Read the live log in Vercel, to see that it has no words, places or addresses in it
- [x] Add the live link to the README
- [ ] Retake the README's pictures of a changed ride

## Done

- [x] Try real requests and changes with Claude
- [x] Run the evaluation on Opus and Haiku
- [x] Rebuild the example rides with Claude
- [x] Run the limit tests on Upstash itself
- [x] Share saved answers between copies of the app
- [x] Check GPX files against the official GPX 1.1 definition
- [x] Stop the change box flickering on phones
- [x] Describe how the app works in `docs/ARCHITECTURE.md`
