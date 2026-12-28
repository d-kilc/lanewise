# To do

## Needed from the project owner

Never paste these into a chat or commit them. They go in `.env.local`, which Git ignores.

- [ ] **Claude key.** In the [Claude Console](https://platform.claude.com), create a workspace called "Lanewise" and give it a monthly spend limit ($20 suggested; the app's own $2 daily cap could otherwise reach about $60 a month). Create a key there and save it as `ANTHROPIC_API_KEY`.
- [ ] **Upstash.** Sign up at [upstash.com](https://upstash.com) (free, no card) and create one Redis database. Save its REST URL and token as `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
- [ ] **Vercel.** Sign up at [vercel.com](https://vercel.com) with GitHub and choose the free Hobby plan, which is for personal or non-commercial use only.

- [ ] **A public contact (optional).** Wikipedia and the map data server ask apps to say who runs them. If you're happy to share an address or web page with them, save it as `CONTACT`. Until then the app only gives a generic name.
- [ ] **Try a GPX file.** Download one from the app and open it in Komoot, Garmin Connect or your bike computer.

## Once the Claude key is in

- [ ] Try real requests and chat changes, and fix what comes up
- [ ] Run the evaluation set on Opus and Haiku, after agreeing the cost (about $1.35 for Opus and $0.03 for Haiku; `npm run evaluate` shows the estimate)
- [ ] Rebuild the example rides with Claude (`npm run examples`)

## Once Upstash and Vercel are ready

- [ ] Run the limit tests against Upstash itself
- [ ] Share saved answers between copies of the app through Redis
- [ ] Set `VISITOR_HASH_SECRET` on the server
- [ ] Deploy a preview, then check that the limits hold there
