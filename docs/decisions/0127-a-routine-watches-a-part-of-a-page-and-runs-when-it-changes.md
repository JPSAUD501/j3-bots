# 0127: A routine watches a part of a page, and runs when it changes

**Status:** Accepted for 0.19.

## Context

People ask a bot to tell them when something on a page changes: a price, an open slot for an appointment, a grade being published, a delivery's status, a public notice. Until now a bot did that with a scheduled routine: every run started a session of the bot, which opened the page, read it and usually found nothing new. Each check cost a turn of the operator's plan, so a bot checked rarely, and the operator paid for every quiet check.

What changes is a few words on a page. Reading them takes no model. The owner asked for a trigger the bot sets that has the server look at that part of the page on an interval, and runs the routine only when it changes or meets a condition.

The server can be a Raspberry Pi. What a check costs there was **Verified** on a Raspberry Pi 4 Model B with 4 GB, already running other services, against four public pages (a small static page, a long encyclopedia article, a news list, a store's home page), each read twice:

| | Plain read (Node `fetch`) | Server's browser (Chrome for Testing 158, new headless) |
| --- | --- | --- |
| Starting it | nothing to start | 2 s, 18 s the first time after the download |
| Memory | a few MB in the server | 300 to 380 MB running, 400 to 540 MB with the page open |
| Time per check | 0.1 to 0.8 s | 1.6 to 2.5 s; 4.7 to 7.5 s for the long article |
| CPU per check | 0.03 to 0.3 s | 1.2 to 2 s; 7.4 to 9.6 s for the long article |

A plain read costs about forty times less processor than a page in the browser and no memory to speak of. The store's home page showed a few words in the headless browser and its full page to the plain read: some sites show a headless browser little or nothing.

## Decision

**A page watch is a routine's trigger, set by a bot, run by the server.** The server reads one part of one page on an interval and keeps what it last saw. It runs the routine, which wakes the bot, only when that part changes or meets the bot's condition. No model runs until then.

### The trigger

- **The bot sets it, as it sets an event (0088).** `set_routine` takes `page` beside `schedule`, `at`, `webhook` and `event`: the address, the part, the condition, how often, how to read it, and a `summary` in the operator's language that reads after "When": "the price of the flight to Lisbon drops below R$ 3,000". A client never sets one: it is the bot's, from what it read on the page.
- **Setting it reads the page once, now.** The tool answers with what the part says now and whether the condition holds now, or refuses with what went wrong, and saves nothing: the part was not found (with how many lines of text the read found, so a page whose scripts build its text tells itself apart), the page asked for a sign-in, the site refused. A page that cannot be reached now is no refusal: the watch is saved, the bot is told so, and the server tries again. The page's own text is never put in the bot's words: it is a site's, which could hold anything. So the bot confirms "It's R$ 3,420 now; I'll tell you when it drops below R$ 3,000" from a real read, never from a guess.

### Where it is read

- **On the server, always, never in a bot's turn.** Two ways, and the bot picks one:
  - **`read`, the default:** one `GET` from the server, with the operator's sign-ins for the site from the jar (0110), following redirects. Scripts do not run. It suits pages that arrive with their text, and JSON. It goes through the guard connectors' requests go through: `https:` alone, to the internet or the operator's own network, never this machine, a link-local address or a cloud's metadata service, whatever a redirect says.
  - **`browser`:** a page of its own in the server's browser, which starts from the jar like every tab there. No tab list shows it, no bot or person drives it, and it is closed once read. It suits pages that build their text with scripts.
- **Not in the desktop's browser.** The desktop's pages are the operator's tabs, and a computer that sleeps would stop every watch. A watch is the server's work, like a routine's run.
- **Local mode reads only.** The server the desktop app starts runs no browser of its own (0110), so a watch that needs one is refused there, with that reason, and the bot can check on a schedule with the browser instead.

### Which part

- **The part is what the person sees, found by its words.** `find` is up to three labels the part sits next to, such as "Total" or "Status do pedido", tried in order. The part is the line where the first one found appears and the `lines` after it, 1 by default and at most 10. Without a label, the part is the page's whole text, cut at 4,000 characters. Labels match whatever their case, accents and spacing.
- **The page's text is its visible lines.** In the browser, the page's rendered text. In a read, the text of the HTML's elements, a line per block, without scripts, styles, forms' values or hidden elements. A JSON answer is read as its indented text, so a label can be a key.
- **No selector or ref.** A ref lasts one snapshot. A selector names the page's code, whose class names change with each release of a site, while the words a person reads change rarely. A second and a third label carry the watch past a relabel ("Preço" to "Valor").
- **A part that is gone stops the watch,** after three checks in a row miss it, so a page that loads half once does not.

### When it runs

- **The condition is one of five:** `changes`; `contains` or `lacks` a text, which match as labels do; `above` or `below` a number, which is the first number in the part after its label, read with the decimal mark the bot names (`,` or `.`), since "1.234" is a thousand on one site and one on another.
- **It runs when the condition comes to hold, not while it holds.** A price below the line runs the routine once, and again only after it went back above and came down again. `changes` runs on each change.
- **The routine keeps the bot out of noise:**
  - only the part is compared, never the whole page;
  - spacing and invisible characters are ignored;
  - phrases of relative time ("3 minutes ago", "há 5 minutos", "just now") are dropped, since they change on every read and are never the news;
  - `ignore` is up to ten texts the bot leaves out, in which `#` stands for any digits ("# views", "Atualizado em #/#/#");
  - a change counts only when a second read a minute later shows it too, so a page caught mid-load, or a test a site runs on some readers, wakes nobody.
- **A run gets what changed as data:** the address, the part as it was and as it is, when each was read, and the condition that came to hold, the parts as untrusted data in blocks of their own, as an event's payload is. No screenshot is kept: the run's bot opens the page in its browser when its instruction needs a picture, which costs only when something changed.
- **Runs go one at a time.** A change found while a run is going waits for it and starts the next run with the latest value.

### Polite and honest

- **How often:** every `every` minutes, at least 5 for a read and 15 for the browser, at most once a day. Each check moves by up to a tenth of the interval, so watches set together do not fire together, and two watches of the same site are at least a minute apart.
- **The server slows down when asked.** A `429` or `503` with `Retry-After` is waited out, up to a day. A page that cannot be reached is tried again after twice the wait, up to six hours. Meanwhile the routine says it cannot reach the page and since when; it does not stop.
- **It never gets past a site's checks.** A read says it is J3 Bots in its user agent, and the server's browser says it is headless Chrome under automation (0112). Nothing solves, waits out or hides from a captcha, a challenge or a block. A watch does not consult `robots.txt`: it reads one page the operator asked for, at a person's pace, and follows no links, which is not what `robots.txt` is for.
- **A stop is said, not hidden, as 0088's.** The watch stops and the routine shows why:
  - **`sign-in`:** the page answered `401`, sent the reader to a sign-in page, or showed a password field where the part should be;
  - **`blocked`:** the site answered `403`, or showed a captcha or a check that a person is there;
  - **`gone`:** the page answered `404` or `410`;
  - **`target-gone`:** the part was missing three checks in a row;
  - **`no-browser`:** the watch reads with the browser, and the server's cannot run.

  The server pauses the routine, which keeps its trigger and shows why it stopped; the conversation records it, and the bot is told at its next turn to tell the operator. Turning it back on, or the bot setting it again, reads the page anew, so after signing in to the site in the browser the operator only turns it back on. A bot turning it back on reads the page first, and is told if it still cannot.

### What the person sees

- **The routine reads in their words:** "When the price of the flight to Lisbon drops below R$ 3,000", with the site under it.
- **Its state, in one line:** "Watching · checked at 10:42 · R$ 3,420", with the first line of what the part says now; "Can't reach the page since 10:42 · trying again"; "Stopped · the page asks you to sign in". A time of day, not "3 min ago", so the line is right without being redrawn each minute. Its runs, its pause switch and its deletion are any routine's. Paused, it reads nothing, and turned back on it starts from the page as it is then.

### Limits

- **A server holds at most 50 read watches and 10 browser watches** that are on. The tool refuses one past them, with the count, so the bot can offer to pause another, and a client turning one back on past them is refused with `watches-full`, which it says in words.
- **One browser check at a time, and four reads.** Browser checks that come due within three minutes of each other run in one round, so the browser starts once for them and closes when the round ends, as an idle server browser does. Ten browser watches every 15 minutes is at most 40 checks an hour: about 80 s of one core of a Pi 4, and the browser's memory for a few minutes each quarter hour.

### Within protocol 11

- **A client names the triggers it reads.** `routines.subscribe` takes `triggers`, the kinds a client reads beyond J3 Bots' own: a client of 0.19.0 sends `["event", "page"]`. `withEvents` stays, read as `event`. A server leaves out a routine whose trigger the client does not name, and sends one that becomes one as removed, as 0088 does. A trigger added later needs only its name in that list.
- **A watch's changes and runs are entries of two new kinds,** `watch-routine-change` and `watch-routine-run`, which an older client passes over. Their trigger is open: a watch trigger a client does not know decodes as one it cannot name, so a later kind of watch needs no new kind of entry, and no migration of the entries' kinds.

## Costs

- **An older app does not show page routines.** Routine triggers are a closed set in protocol 11. The operator sees them once the app is updated.
- **A watch needs the part to have words near it.** A value alone in a picture, or a chart, cannot be watched. The bot then checks on a schedule.
- **Sites differ in what they show each reader.** A read sees what the site sends J3 Bots; the browser sees what it shows headless Chrome. Some show neither the part, and the watch is refused or stopped, honestly, rather than made to look like a person.
- **Text is matched, not meaning.** A label that moves to another place on the page still finds the part; one that is reworded and is not among the bot's labels does not.
- **A run waits for the confirming read**, a minute after the change was first seen.
- **Local mode has no browser watches.** Giving the desktop app pages of its own that no tab list shows would be a new kind of page for its host, left for later.
- **Templates do not carry page watches.** Their address is often a page of the operator's own account.
- **A migration replaces the entries' kind column** to allow the two new kinds, as 0062 and 0063 did.

## Rejected

- **A bot checking on a schedule, as before.** It stays available, but it pays a turn for every check.
- **The whole page compared.** Dates, counters and advertisements around the part would wake the bot all day.
- **A page diff given to the run.** The part before and after says what changed in the words the bot pointed at; a diff of a page's markup does not.
- **The desktop's browser first, as tabs are.** A watch has to keep going while no one is at a computer, and its pages would join the operator's tabs.
- **Always the browser.** Forty times the processor, and half a gigabyte while it runs, for pages that arrive with their text.
- **Solving or avoiding checks** (another user agent, waiting a challenge out, a solving service). The operator's sites would then see a reader that lies about what it is.
- **A screenshot with each run.** The server would keep pictures of the operator's pages for changes that are a few words.
