# Performance

What keeps J3 Bots fast and light, the two budgets CI holds every change to, and the speed bench that measures how fast the clients feel. A change that loads more before a window shows anything, or sends a client more through a turn, fails its pull request until it either stops doing so or raises the budget and says why. The approach follows T3 Code's own regression budgets (`docs/internals/16_performance-regressions.md`, **Read** at `64fe9a6`). Why J3 Bots loads, sends and indexes as it does is in [decision 0105](../decisions/0105-the-web-client-loads-what-a-window-shows-and-ci-holds-it-to-a-budget.md).

## The web budget

What a browser loads before each window of the web client can show anything, in gzipped bytes, as the server sends it. A window's first load is its page, its route's code, every chunk and stylesheet those import statically, and the sentences that code shows, in one language: the longer one, Brazilian Portuguese, stands for either.

| Window | What it is |
| --- | --- |
| `app` | The app: the roster, a conversation, a room |
| `quick` | Quick access, the desktop app's small window |
| `record` | The desktop app's screen recorder |
| `screen-bar` | The bar of a bot on the person's screen, on the desktop app (decision 0192) |
| `screen-marks` | What that bot draws over the screen |
| `app-window` | A bot app in its own window, on the desktop app |
| `mini-app` | A bot's panel and apps, opened in Telegram (decision 0136) |
| `setup` | The page a phone opens to set up the Android app (decision 0139) |

The budgets live in `apps/web/bundle-budget.json`. CI's **Web budget** step builds the client and checks them:

```sh
pnpm web-budget             # build, report each window, and fail over budget
pnpm web-budget --update    # build, report, and write new budgets
```

The report lists each window's first load raw and gzipped against its budget, and the code loaded later, on demand. `--update` writes each budget as what it measured plus 2 %, rounded up to a KiB, so a small change passes and a new dependency does not.

**Over budget.** First ask whether the window needs the new code before it shows anything. A dialog, a page of Settings, a viewer or anything else opened from the app once it is up is a `deferred` component (`apps/web/src/lib/deferred.tsx`), which keeps it out of the first load. Deferring costs what moving shared code costs (below), so measure every window, not only the one it leaves; a component reached only through a module that brings more with it moves to a module of its own. If the window does need it, raise its budget by hand to the next KiB above what it measures, or the one after when that leaves less than about 100 bytes, and say in the pull request what grew and why. The entry every window loads names the files loaded later by their hashes, so a change to one of those alone moves each window by up to some 50 bytes, and a budget right on its window would fail a change that added nothing to it. `--update`, with its 2 %, is for a window's first budget.

**Shared code stays shared.** Moving code every window loads behind an `import()` of its own (a contract's schemas, a store) usually makes every window's first load larger: the bundler splits the chunk the windows share around what the new chunk needs, and each window then loads both halves and the names they pass each other. Loading the bot apps' RPCs that way grew the recorder's first load by 2.7 KiB, though the schemas it took out weigh 0.9 KiB. Measure before you move it. A new window that imports one hook through `client-runtime/react` does the same: the Mini App's page read its client with `useReadable` from that index, which split five modules out of the chunk the windows start from, and every other window's first load grew by about 3 KiB gzipped, with the same bytes raw. It imports `@j3-bots/client-runtime/react/readable`, a module with only that hook, and the other windows lost those 3 KiB again. A window of its own imports a hook from the smallest module that has it. The reverse splits it too: the page a bot draws on over the screen needs nothing of `app/context`, which every other window imports, and the shared chunk was split around it, 6 KiB gzipped more in each of them. It imports the module all the same (`apps/web/src/screen/ScreenMarksLive.tsx`), which index.html loads in any case. What a window defers that the app loads at once splits it the same way, once per `import()`: the Mini App's waiting cards, its visual and connector app page and its browser page, each deferred on its own, grew the app's first load by 2 KiB more than in one module they share (`apps/web/src/miniApp/pages.ts`). One schema is enough: the code that tells the page's errors and waits, loaded once the page is up, read each report with its schema from `contracts` and imported the desktop bridge, and every window's first load grew by 3 to 5 KiB. It asks the client, which has the schema already (`usageEvent`), and is handed the bridge. The router does the same unasked: it puts a route's own `errorComponent` in a file apart, and quick access having one grew every window by 6 KiB. What a window says when its whole page breaks is in `components/PageBroke.tsx`, for all of them.

**Only what a window uses.** `contracts`, `client-runtime`, `design-tokens` and `i18n` declare in their `package.json` that importing them does nothing but define (`"sideEffects"`; design-tokens' stylesheets are the exception). So a window that imports one name through a package's index loads the module that defines it, not every module the index lists. Without it, everything an index reaches went into the code all three windows share: the recorder's first load carried the conversations' store and the themes the app draws, 56 KiB it never ran. On its own the bundler drops an unused module only when nothing at its top level could have an effect, and reading a value inside a template counts as one. When the catalogs began to name Settings' pages that way, every window kept a part of both: that split the chunk the windows share, 3 KiB gzipped more in each, and gave the app every sentence at first, 24 KiB more. `i18n` declares it since. Keep it true: a module in those packages declares at its top level and runs nothing there that another module counts on, as the bundler drops a module none of whose names a window uses. It keeps all of a module whose names a window uses that builds a service and its layer at its top level: the Mini App used one function each of the browser's and the secrets' stores, and loaded both stores and the settings' with them, 10 KiB raw, until those functions moved to modules of their own (`stores/browserView.ts`, `stores/secretId.ts`).

**Only the sentences a window shows.** The build gives each window the sentences whose keys its code names (`apps/web/i18n/plugin.ts`): the recorder carries about a hundred sentences, not three thousand. Those that only code behind `deferred` names are left out of the first load: `deferred` fetches them, in the shown language, with the first such code, and draws nothing before both are here. An `import()` outside `deferred` waits for no sentences, so what it loads has its sentences in the first load; the build finds that by itself. A key is named by its string, by a template whose words before the first value begin it (`` `avatar.shape.${shape}` ``), by a string ending in a dot that begins it, or, for a plural pair, by the name the two share. A key built from a value at its start (`` `${group}.title` ``, `group + ".title"`) fails the build, which could not find it. One hidden any other way is missing from the built window, which throws `Missing message` where it reads it; the development server and the tests have every sentence, so only a built window shows that. What is long and few sessions read lives outside the catalog and loads with its own code: What's new's entries (`@j3-bots/i18n/release-notes/catalog`), and the words of a phone step (`@j3-bots/i18n/phone-steps`), which a work fold loads as it opens on one (`usePhoneStepWords`).

## The wire budget

What the RPC socket sends a client, in bytes of JSON as the socket writes them before deflating them (below), as it connects to a home in long use and through one ordinary turn. The test that holds it is `apps/server/src/rpc/wireBudget.test.ts`, part of `vp run test`. It seeds:

- eight bots and two rooms;
- one conversation of about three thousand entries, the others short;
- sixty messages in a room.

It then opens every subscription a client opens and runs one turn: the operator's message, four work steps and the bot's reply.

| Budget | Measured when set |
| --- | --- |
| A conversation's first frame (its newest hundred entries): 55,000 B | 50,181 B |
| The roster's first frame: 12,300 B | 11,158 B |
| Everything every subscription sends through the turn: 22,800 B | 20,770 B |

It also fails when a subscription sends a frame that repeats the one before it, byte for byte: that is a change sent whole for nothing.

Each roster frame carries the version a client resumes from ([decision 0157](../decisions/0157-the-roster-resumes-from-a-version-of-the-servers-run.md)), about 28 B: a run of 40 random bits and a number. Through the turn's twelve roster frames that is about 340 B, and the turn measured 20,425 B with them. The operator's message is sent three times through the turn, as it is sent, as the engine takes it and as the bot reads it ([decision 0182](../decisions/0182-a-message-shows-whether-its-bot-read-it.md)), where it had been sent twice: about 420 B more, and 20,770 B in all.

Each bot in the roster carries its temperament and what last happened to it, which its avatar shows ([decision 0189](../decisions/0189-a-bots-face-carries-its-temperament-its-mood-and-its-work.md)): about 33 B for a bot that has neither and about 145 B more for one that has set its temperament and worked, and the roster's first frame measured 11,158 B with them.

When it fails, its message lists every frame it measured, by subscription, with its size and what it carried. Look first for what is sent whole where a part changed, or sent when nothing did. If the growth is real, raise the budget in the test to about a tenth over the new measurement and say why in the pull request.

## Socket compression

The RPC sockets deflate each message of 1 KiB or more on its own when the client offers `permessage-deflate`, as every browser does ([decision 0154](../decisions/0154-the-rpc-socket-deflates-each-message-on-its-own.md)). The level is 3, chosen on the speed bench's own frames, a roster, four conversations' snapshots and a page of history of each, 545 KiB of JSON, deflated one by one on an Intel i7-7700HQ under load:

| zlib level | Size | Speed |
| --- | ---: | ---: |
| 1 | 20.9 % | 70 MB/s |
| 3 | 19.9 % | 61 MB/s |
| 6 (zlib's default) | 18.1 % | 32 MB/s |
| 9 | 17.9 % | 24 MB/s |

In the whole server, deflating delays a 100 KiB snapshot's last byte by 1 to 12 ms on that laptop. A Raspberry Pi 4 is taken to be 4 to 5 times slower at it, a Pi 5 1.5 to 2 times (**Assumed**; not measured on a Pi): about 8 to 13 ms on a Pi 4, for a snapshot that then crosses a 4 Mbit/s link as 20 KiB in about 40 ms instead of 200 ms. Before moving the level, measure it again on the frames, as `wire.*` in the speed bench reports them.

## The first load's requests

What the web budget counts is fetched in as few rounds as the page can manage.

- **Preloads.** A script in `index.html`, written by the build (`apps/web/build/preload.ts`), finds the page's window from its path and its language from the person's choice or the browser's, and asks for that window's route chunks, everything they import, and its sentences as `modulepreload` and style preloads. Without it the router discovers them only after the entry has run, and each chunk's imports only once that chunk arrives: on the phone profile that was some fifty requests in three waves before the socket opened.
- **Stored compression.** The build keeps each text file of 1 KiB or more beside it as Brotli at quality 11 and as gzip at level 9 (`apps/web/build/precompress.ts`), and the server sends those copies as they are ([Server: configuration](../architecture/server.md#configuration)), so a first load costs the server no compression and the browser gets the smallest files.
- **The server's word and the ticket at once.** The client asks `GET /api/server` and for its socket ticket together, so a connection waits one round trip for both ([Clients: connecting](../architecture/clients.md#connecting)).
- **The desktop app** keeps V8's compiled code for its scripts between launches (`codeCache` on its scheme), as Chromium does for an HTTPS site.

## The database

The server keeps no planner statistics, so every read that runs on each change needs an index that answers it as written ([Server: data](../architecture/server.md#data)). To check a new query on a database of long use:

1. Seed a copy of a migrated database.
2. Run `EXPLAIN QUERY PLAN` on the statement exactly as the code sends it.
3. Confirm the plan has no `SCAN` of a table that grows with use: entries, changes, wakes, dispatches, turns, work steps.

A partial index serves a query only when the query's filter implies the index's, so a `json_extract` in a query and in its index must read the same.

An index for a foreign key's child column keeps a cascading delete from scanning that table once per row it removes. Add one with any new reference to `entries`, `dispatches`, `wakes` or `turns`.

A list reads its rows together: one query for every row's value of a kind, not one for each row. The roster reads each bot's state, each conversation's and room's last entry, last message and read mark, and each Telegram conversation that way, in about twenty-five queries however many bots and rooms there are, where it made a dozen or more for each bot and a few for each room before. Such a query ranks each row's candidates with `ROW_NUMBER() OVER (PARTITION BY …)` in the order the single row's `LIMIT 1` used, or asks a correlated subquery per row, so each candidate is still found through an index. What a row shows is found through one that leaves out a bot's work (migration 0120), so a conversation of nothing but work costs no more than any other. On the speed bench's database (20 bots, 5 rooms, about 20,000 entries), on an Intel i7-7700HQ laptop under load, a roster took 26–35 ms before and 4–5 ms after, measured warm in the process, and `server.roster.snapshot`, from a socket's request to its frame, went from a median of 24 ms to 10 ms.

A reconnect, or a start from the device's copy, resumes the roster in place of reading it whole ([decision 0157](../decisions/0157-the-roster-resumes-from-a-version-of-the-servers-run.md)). On the same database and laptop, the phone profile's reconnect received 2,098 B of roster in place of 23,525 B, and the server answered a resume from its latest version in a median of 1.1 ms (`server.roster.resume`, 503 B raw, 260 B deflated) against 7 ms for a snapshot. The time until the reconnected roster is current stayed the same, about 940 ms: on the phone profile the link's latency is most of it.

## The speed bench

How fast the clients feel, measured the same way before a change and after it. The budgets above hold bytes; the bench measures time: what a person waits for on a first visit, on a return, opening and switching conversations, sending, and coming back online, in the real web client against a real server. It is a measuring tool, not a test. It asserts nothing, no CI job runs it, and its numbers are compared only with numbers from the same machine.

```sh
pnpm speed-bench seed                          # once: a seeded home in ~/.cache/j3-bots-speed-bench
pnpm speed-bench run                           # build the web client, measure, write a report
pnpm speed-bench compare before.json after.json
pnpm speed-bench show report.json
```

**The fixture.** `seed` starts a development server of the checkout in a home of its own, with bots on the scripted agent (the first start downloads the engine, about 200 MB), and seeds it through the server's own RPC: 20 bots, 5 rooms of 4, photos, a visual, a work fold, a question and a few turns. It then clones those entries in the database to about 20,000, as a home in long use holds: 8,000 with the first bot, 1,500 with each of the next four, 150 with each other bot and 750 in each room. A browser profile is paired with it. Every `run` puts the seeded database back first, so a run before a change and one after it start from the same data. `--fixture <dir>` keeps it elsewhere, `--port` moves it off ports 4770–4772, and `--force` seeds again, which a change to the database's shape that a migration cannot carry would need.

**A run.** `run` builds the web client (`--no-build` uses the one built), starts the server on the fixture and drives Chromium (playwright-core's, or `J3_BENCH_CHROMIUM`) through every flow, under two profiles:

| Profile | What it stands for |
| --- | --- |
| `phone` | A mid-range phone on 4G reaching a home server: 150 ms added to each round trip, 4 Mbit/s down, 1.5 Mbit/s up, the CPU four times slower (the DevTools protocol's throttling) |
| `desktop` | This machine as it is, on loopback |

Each run of a profile starts from a copy of the paired profile: the first visit with no HTTP cache and no service worker (`cold`), a return with both (`warm`), opening the longest conversation, a second one, a room and the first again (`open`), switching between five, five pages of earlier messages, sending (from Enter to the bubble, to the request, to the server's answer) and three seconds offline (`reconnect`). A timeline counts as shown once it draws a screenful of rows. The phone runs three times and the desktop five unless `--runs` says otherwise; `--profiles phone` runs one. A run whose browser crashes, as one can on a machine short of memory, is left out, and the report counts only the runs that finished. After the browser, `server.*` times the reads a client starts with over a bare socket on loopback, twenty times each, the roster also resumed from its own snapshot's version (`server.roster.resume`), and accepting a message to a bot and to a room (`--no-server` skips it). `wire.*` gives the snapshot frames' sizes raw and deflated, the CPU deflating them costs, and whether the server takes up `permessage-deflate` when a browser offers it.

**The report** is one JSON file in the fixture's `results` folder (or `--out`): every sample of every metric with its median and 90th percentile, the commit (and whether the checkout had changes), the machine, Node and Chromium. `compare` prints two reports' medians side by side as a Markdown table, for a pull request, and says when the two ran on different machines or fixtures. A whole run takes about a quarter of an hour, most of it the phone's; run the two you compare one after the other, on a quiet machine.

## What was measured

The figures behind the budgets, before and after the changes of decision 0105 on the same code. Web sizes are from the production build. The server figures are from its bundled build on an x86 desktop, with a stand-in engine and no client connected.

**First load, by window** (gzip; raw in parentheses):

| Window | Before | After |
| --- | --- | --- |
| `app` | 783.4 KiB (2,506.8 KiB) | 682.4 KiB (2,119.9 KiB) |
| `quick` | 614.7 KiB (1,961.8 KiB) | 586.8 KiB (1,820.5 KiB) |
| `record` | 368.3 KiB (1,211.5 KiB) | 332.3 KiB (1,068.2 KiB) |

Before, the server sent these files uncompressed, so their raw size is what crossed the network: 2,506.8 KiB for the app, against 682.4 KiB after.

**One turn on the socket.** 28,663 B before, when 9 of the roster's 21 frames repeated the frame before them. 18,749 B after.

**Deleting a busy bot**, in a database of long use (ten bots, 32 thousand entries, 30 thousand wakes, dispatches and turns), took 94 s before and under a second after. The reads the roster and the turn machinery make on each change went from 3–24 ms each to under 0.1 ms.

**The server**, idle a minute and a half after it starts:

| Release | Resident memory | Start, until it answers |
| --- | --- | --- |
| 0.13.0 | 157 MB | 0.80–0.87 s |
| 0.14.0 | 161 MB | 0.84–1.21 s |
| With these changes | 163 MB | 0.83–1.02 s |

The start is the time from launching the process to the first answer on an existing home, over five starts each. Neither figure counts the engine, which runs as its own process.
