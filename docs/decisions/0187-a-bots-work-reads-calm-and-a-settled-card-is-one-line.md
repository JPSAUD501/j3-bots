# 0187: A bot's work reads calm, and a settled card is one line

**Status:** Accepted for 0.28.

## Context

The conversation showed a bot's work in a programmer's terms. While a turn ran, its line counted steps alike ("Using the browser · 7 times"). Once it ended, the turn folded into "Worked · 6 steps" above the reply, with a chevron. Opened, every step carried a check mark, and a step that failed carried a red X and "· 1 failed", even when the bot tried again another way and succeeded. A card the operator had answered, such as a request for help signing in, stayed as big as it was while it asked, with "Done. The bot carries on." at its foot.

Most people who use a bot are not developers. To them a count of steps says nothing, a red X reads as an error they must act on, and an answered card that keeps its full size reads as a question still open. The reply is what they came for, and the work around it took more room than it.

## Decision

**What a bot is doing reads as one short sentence of its goal, its finished work is a small link under the reply, a failure it got past is no failure, and a card the operator settled folds into one line.**

- **While it works.** The line says what the bot is trying to do, and changes as that changes: the step of its plan it is on, in the bot's own words, else what its step does in plain words, as closely as the server says it: a browser step by what it does on the page ("Clicking on the page"), which a working bot's state now carries (`browserAction`), else by its kind ("Running a command", "Reading a file"). It never names a tool J3 Bots cannot word, a path or a command, and never counts steps. Three small dots beside it say the bot is getting on with it; they stop while it waits, goes quiet or is out of touch. A press on the line opens the steps so far.
- **Once it has finished.** The turn's work stands under the reply it led to, as a small, muted "See what it did", with no chevron and no count. A turn that stopped or failed says so before it, "Stopped", "Failed", the latter in the blocked tone.
- **Opened.** Steps are plain lines. A step that is done has no mark. A step with more to show, the command, the path, what it wrote, has a small chevron, and that detail is one more press in. Steps alike in a row, and a browser batch, are one line that says what they did and where ("Used the browser · shop.example"), never how many times or steps; only where a plural is the work itself does a number stay ("Ran 3 commands", "Read 6 files").
- **A failure the bot got past.** A failed step with a step after it in the turn that worked is worked around. It has no X, and a neutral note says so ("didn't work at first, so it went another way"). A line of several steps says a failure the same way, never how many failed or at which step: "didn't work" for one the bot did not get past, the note for one it did. Red stays for a turn that failed as a whole and for what needs the operator. A failure the bot did not get past, in a turn that ended well, is muted.
- **A settled card is one line.** Once a card the operator was asked has an outcome, it folds into a line: a check when what it asked for happened, a dash when it did not, what came of it, and the site or the answer, smaller ("✓ Signed in to the account · shop.example.com", "— You didn't send “GitHub token”"). A press opens the card as it closed. This holds for every card that asks the operator something: a question, an approval, a credential, help in the browser, a secret to save, a connector's sign-in, input and addition, a bot app's deletion and an extension. A routine's track and a notice keep their shape.
- **Every client.** The web and desktop client and the Android app draw the same, from one set of rules and words in `client-runtime`.
- **The run counter goes.** The fold no longer carries the run its work is on (`WorkFoldEntry.run`), which only that count read. A client built before this reads a fold without it as one with no run.

## Costs

- **The steps while a turn runs are less visible.** They open from the line itself, with no chevron to show they are there. A person who wants them finds them by pressing the line, as the design trades discoverability for calm.
- **Worked around is a guess from order.** A failed step followed by one that worked may not have been retried at all; the later step may have done something else. Saying "it went another way" is true from the operator's side, who sees the turn succeed, but it can overstate what the bot meant.
- **An answered card's wording is a tap away.** What the operator was asked, and the closed card's longer sentence ("Dismissed. The bot reads this as a no."), are no longer on screen until the line is pressed.

## Rejected

- **A count of steps, while working or finished, or of failures.** It measures effort, which the operator did not ask about; "step 3 failed" points at a place in a list the operator never saw.
- **No affordance at all for finished work, or a bare chevron.** The steps matter when something went wrong, and a chevron with no words is easy to miss and says nothing.
- **Keeping "Worked" as the finished line.** It repeats what the reply already shows.
- **A new field for a goal sentence the engine would write.** The plan already carries the bot's own words for its steps, and the step's kind words the rest.
