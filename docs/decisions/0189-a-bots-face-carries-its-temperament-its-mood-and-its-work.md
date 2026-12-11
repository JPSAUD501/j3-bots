# 0189: A bot's face carries its temperament, its mood and its work

**Status:** Accepted for 0.28. Amends [0052](0052-motion-follows-palco.md): what an avatar does by itself is shaped by its bot's temperament, its mood and the hour, and it marks a few moments.

## Context

Since 0.21 (**Fôlego**) an avatar breathes, blinks, glances and answers taps, and every bot does it the same way. Its shape adds a little flavour to which idle moves it picks; nothing else tells one bot from another. A bot that has just finished an hour of work the operator asked for looks the same as one that answered "hello". A bot reading files, one writing them and one running a command show the same working pose. In a room, the members draw side by side and take no notice of each other.

The owner asked for real personality, as the products they value have it, each described here in words only: a robot whose emotions move with what really happens to it, genuine rather than clownish; an assistant whose expression is made of layers, with short signature moments; one that reacts to the tone of the conversation; a mascot whose personality is in its tempo and posture; a pet whose traits show over time and which never makes its owner feel guilty; a desk robot with a daily rhythm; eye animations driven by a few parameters per emotion; and agents whose animation follows what the agent really does.

[Decision 0052](0052-motion-follows-palco.md) and its guard rails stay: one model in `avatarMotion.ts` that renderers only draw, quiet under 44 px, reduced motion as it is.

## Decision

**A bot's avatar carries its temperament, which the bot sets from its job; a mood that a real event left it in, which fades on its own; the kind of work it is on; and the hour. It marks a few moments with a short show, and a room's members see each other.** All of it is data in the design tokens (`avatarPersonality.ts`), read by the one model, so the web and Android move alike.

### Temperament

A temperament is three axes, each `low`, `mid` or `high` (`Temperament` in the contracts):

| Axis | What it is | What it changes |
| --- | --- | --- |
| **energy** | The bot's tempo | How slowly and deeply it breathes (a low bot's breath is about a third longer and a quarter deeper), how long it goes between the things it does by itself (about twice as long when low, half when high), how big its moves are, its answers to taps among them (0.7× to 1.28×), how it stands (settled, or up on its toes with its antenna up), how much its weight sways, how long a blink takes |
| **curiosity** | Where its attention goes | How often it glances about and how far, how wide its pupil is, how often it blinks, how much a pointer close by draws it |
| **warmth** | How much of what it feels it shows, and how much it turns to others | How strongly a mood shows on it (0.55× to 1.4×), a slight smile at rest when high, how far it leans toward the pointer or a teammate it looks at |

Each level also adds a few idle moves to those the bot picks from: a calm bot stretches, tilts and hums; a lively one bounces, taps and shuffles; a curious one looks around and peeks; a warm one hums and winks. They mix with its shape's favourites, never replace them.

Three axes, because each one changes something a person can see and names it in plain words. Tempo, attention and expressiveness are the three things the references set apart; more axes would overlap (a "playful" axis is energy with warmth) and would need finer differences than a face of one eye can show.

- **The bot sets it itself, from its job.** Nobody configures it: there is no setting and no picker. `update_profile` takes the calling bot's own `temperament`; a teammate's is refused, since it comes from that bot's own job. The tool's description says how each level reads from a job.
- **A new job clears it.** When a bot's job changes and the same change sets no temperament, the server clears it, and the bot sets it again from the new job.
- **It costs no turn of its own.** While a bot has none, every envelope it is woken with, but a routine run's, ends with a line asking it to set it in that turn, with nothing said about it. A new bot sets it in its opening; an existing one, at its next wake from the operator, a room, a teammate or the system. A routine's run is left out: it works for the routine alone, and its message must say nothing else. Until then it shows the middle of every axis. Spending a turn on each existing bot at upgrade would wake every bot at once for no work the operator asked for.

### Mood

A mood is one of six, each from an event the server reports, and each fades on its own (`Bot.moment`, `botMood` in `client-runtime`):

| Mood | When | For how long |
| --- | --- | --- |
| **proud** | It ended work the operator asked for: a turn a message or answer of theirs woke, with at least one step | Strongest at once, gone by 6 minutes |
| **relieved** | It set off again after a turn that failed, such as one a usage limit ended | 4 minutes |
| **focused** | It has been at one turn for 3 minutes; full at 8 | While the turn runs |
| **content** | It ended any other turn well | 5 minutes |
| **calm** | 20 minutes after its last turn ended; full at 30 | Until sleepy |
| **sleepy** | 90 minutes after; full at 2 hours | Until it is woken |

A mood shows at rest, subtly, mostly in the eye and the posture: the lids' height and slant, the pupil, the glint, a smile under the eye and a blush on the cheeks beside it, how the body stands and where the antenna points. Proud stands a little taller, its eye open and bright over a broad smile; relieved lets its antenna and shoulders down, breathes out longer and smiles a little; focused slants its upper lid and narrows its pupil; content smiles and blushes; calm and sleepy lower the lids, sleepy until it nods off.

- **A glad face reads glad at once.** The face has one eye and no mouth, so anything in the middle of it reads as a mouth. A glad eye stays open with a small smile, a ‿, under it, where a mouth would be; shut in a moment or a tap's answer, it is a dark, rounded ∩, never without the smile. A lower lid pushed up into the eye read as a droopy, sad eye, a blush right under it as tears, and the shut eye's wide white arch as a frown, so none of them is used for a glad face. A mood also tilts which idle moves the bot picks, by its energy: a calm proud bot preens, a lively one bounces.

- **Only good or neutral moods.** There is no sad, bored or sulking mood, and none that waits on the operator: being needed shows as waiting and being stuck as blocked, as before, and those come from a real card or a real failure only.
- **Never without its event.** The server reads the moment from the bot's turns in its conversation and its rooms (a routine's side session and quiet turns are left out); the client only fades it with time. A bot that waits on the operator or is blocked shows no mood.

### Work

A working bot's pose says what its step is, from what the client already receives (`activityKind`, `tool`, as the work display of [0187](0187-a-bots-work-reads-calm-and-a-settled-card-is-one-line.md) reads them):

- **reading** (a file read): its eye jumps along a line in short steps and sweeps back to the start of the next, its antenna bent over like a lamp;
- **writing** (a file edited): bent over, its eye low, it ticks along in a quick burst of keys, then glances up at what it wrote;
- **browsing** (the web, or its browser): sitting back, its eye wide, it glides across the screen and rests on what it finds, now and then a click;
- **running** (a command): its eye narrowed and still, its antenna straight and humming, the body keeping a steady pulse;
- **searching**: its eye wide, darting from one far spot to another;
- anything else keeps the working pose of before, its eye wandering a little and looking up now and then.

Each is told by its rhythm within a couple of seconds, not only by its pose, since a still of one looks much like another.

A bot the operator holds in a drag ([0188](0188-bots-put-together-by-hand-build-their-team-themselves.md)) shows its fright alone: its mood and its work wait until it is set down, so a bot carried away from its reading does not keep reading, or smile through its fright.

### A team that sees itself

- **In a room's conversation**, the members in its header look at the member answering, and nod to it as it finishes its part.
- **Members that share two rooms or more** wave their antenna to each other as the header shows. The client reads it from the rooms it already has; nothing new is counted.

### Moments

At 44 px and up, an avatar marks, once, a moment it hears of within 45 seconds:

- **a big task done**: work the operator asked for that ran 10 minutes or more;
- **a first task**: the first work it ended, asked by the operator;
- **a milestone**: its 10th, 25th, 50th, 100th, 250th, 500th or 1000th turn of work ended well;
- **back on its feet**: it set off again after a failure, and composes itself.

Each plays by its energy: for a big task done, a calm bot stands tall and smiles where a lively one jumps and spins. Avatars of one bot that show together play it together; one that shows later lets it pass.

### The hour

An idle bot grows drowsier late at night in the operator's own time: from 9:30 pm, deepest from half past midnight to 5 am, gone by 7. On the day's first open of the app, the bots that show stretch, as on waking. Both happen only at rest: they never hide work, a card waiting or a block.

### What stays

Under 44 px an avatar stays quiet: its temperament slows or quickens what little it does and its mood shows in its eye, but it starts nothing of its own, marks no moment and does not stretch. Reduced motion is as before. The model stays one, in `avatarMotion.ts`; the renderers set its bearing and draw.

## Costs

- **A temperament is the model's judgement of a job.** Two bots with similar jobs may come out different, and a job that says little gives a middle temperament. The operator cannot correct it except by rewording the job.
- **The ask rides every envelope until the bot complies.** A bot that ignores the line keeps getting it, a sentence each time; it is short, and the bot sets it the first time it follows it.
- **A mood's times are guesses.** Six minutes of pride, ninety minutes to sleepy: tuned by eye, not measured with people.
- **Each roster read counts a bot's ended turns with work**, for its milestones. It is one grouped query over every bot, like the roster's other reads.

## Rejected

- **A setting or a picker for temperament.** The operator should not have to describe a bot's character; its job already does.
- **Choosing a temperament from the shape.** It was prototyped for 0.21 and rejected then: the shape is the operator's choice of look, and two bots of one shape would move alike.
- **A wake of its own to set the temperament for each existing bot.** It would spend a turn on every bot at upgrade for nothing the operator asked.
- **A mood the bot reports about itself, or one read from the conversation's tone.** It cannot be checked, and a model asked how it feels tends to perform. Events the server records are honest.
- **Sad, bored or lonely moods.** They make the operator responsible for the bot's feelings, which the references that do this well avoid.
- **Accessories.** Left out on purpose: the face stays one eye and an antenna, with a smile under the eye when it is glad.
- **A glad eye made by a lower lid or a cheek pushed up into it, or a shut eye bent into a wide arch.** On a face with no mouth they read as sad or as a frown.
