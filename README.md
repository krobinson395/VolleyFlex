# VolleyFlex

A website that matches volleyball players to positions for each game, for season-long teams and quick pickup games.

The project is in early development. Start with the [specification](docs/SPEC.md), the [matching rules](docs/MATCHING.md) and the [roadmap](docs/ROADMAP.md).

## Run it locally

You need Node.js 26 and [Docker](https://www.docker.com/products/docker-desktop/).

```
npm ci
npm run db:start
npm run dev
```

The first `db:start` downloads the database, which takes a few minutes. Then open http://localhost:3000. Before opening a pull request, run the tests for what you changed, and `npm run typecheck`, `npm run lint` and `npm run build`. GitHub runs every check on the pull request.

Pickup mode is off until the site knows where its database is, and the home page says "Coming soon". To turn it on, copy the example settings and restart `npm run dev`:

```
cp .env.example .env.local
```

Run `npm run db:stop` when you finish. The local database has a well-known default password, and other devices on your network may be able to reach it while it runs. Never put real player data in it.
