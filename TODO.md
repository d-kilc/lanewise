# To do

## Needed from the project owner

Never paste keys into a chat or commit them. They go in `.env.local`, which Git ignores, and in Vercel's own settings.

- [x] **Claude key**
- [x] **Upstash database**
- [x] **Vercel account**
- [ ] **Put it online.** Import the repository in Vercel. The steps are in the README under "Putting it online".
- [ ] **Check the monthly spend limit** in the [Claude Console](https://platform.claude.com/settings/workspaces). $20 is suggested: the app's own $2 daily limit could otherwise reach about $60 a month.
- [ ] **Choose the Claude model.** The README compares Opus and Haiku under "Evaluation". Opus is the default. To switch, set `CLAUDE_MODEL`.
- [ ] **Decide on map data.** The free server is often too busy. A private copy of the world map would cost a few dollars a month.
- [ ] **Try a GPX file.** Download one from the app and open it in Komoot, Garmin Connect or your bike computer.
- [ ] **A public contact (optional).** Wikipedia and the map data server ask apps to say who runs them. If you're happy to share an address or web page with them, save it as `CONTACT`. Until then the app only gives a generic name.

## Once it is online

- [ ] Check the whole path on a computer and a phone: request, change, stop, GPX
- [ ] Check that the limits hold there, and that the log has no words, places or addresses in it
- [ ] Add the live link to the README, and retake its pictures

## Done

- [x] Try real requests and changes with Claude
- [x] Run the evaluation on Opus and Haiku
- [x] Rebuild the example rides with Claude
- [x] Run the limit tests on Upstash itself
- [x] Share saved answers between copies of the app
- [x] Check GPX files against the official GPX 1.1 definition
