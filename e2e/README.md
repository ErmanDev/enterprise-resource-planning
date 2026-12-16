# Tests of both apps, online and offline

Opens the real desktop and phone apps in a browser, does every create, update and delete by hand on every page, with and without a connection, and checks the database after each one. Ends with a PDF report in `docs/`.

Needs Docker running, and the dependencies of `server/`, `desktop/` and `mobile/` installed.

```
cd e2e
npm install              # first time only
npx playwright install chromium   # first time only
npm test                 # about 25 minutes
```

It never uses the live server. It starts its own (`ibms-e2e`, ports 5632x) with the demo company, builds both apps against it, and refuses to run a build that contains a hosted Supabase address. The server is removed at the end.

| Command | What it does |
| --- | --- |
| `node run.mjs --keep` | Leaves the test server running afterwards |
| `node run.mjs --quick --only eggs,stock` | Reuses that server and the last build, only these groups |
| `node run.mjs --quick --what "photo\|budget"` | The same, only the changes with such a name |
| `node report.mjs` | Writes the PDF again from the last results |

Only a full run writes to `docs/`; the others write `.work/partial-report.pdf`. With `--quick`, changes made by the run before are still there, so a check can say "the record is already there".

## Adding a check

Add a `change({...})` to a file in `tests/`. It runs once online and once offline; `db` is a query that must go from 0 to exactly 1. The options are explained above `change` in `harness.mjs`. The report lists every change the apps can make that no check tried.

When a failure has been looked into, describe its cause and solution in `CAUSES` in `report.mjs`. They are shown only while that check still fails.
