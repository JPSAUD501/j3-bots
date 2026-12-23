# 0195: A bot on the screen hears the person as they speak, over a call of the page's own

**Status:** Accepted for 0.30. Builds on [0192](0192-a-bot-on-the-operators-screen-runs-beside-the-engine.md).

## Context

A bot on the operator's screen first took their voice a request at a time: they pressed the microphone, spoke, and the recording went once they stopped. A click came some 5 s after the word that decided it. The owner asked for more: the microphone stays open, the bot acts while they are still speaking and takes a correction in the middle of a sentence, and no request takes a press. It had to run on the plan the operator already pays for, through a proxy where they use one, with no API key and no local speech model ([0107](0107-dictation-goes-to-the-operators-cloud-provider-and-the-server-runs-no-speech-model.md)).

Codex has a live voice for a ChatGPT account, which J3 Bots reaches as it reaches Codex: `thread/realtime/start` over WebRTC. It gives the words of what it hears about a second after each is said, and answers aloud in a voice of its own. It takes no pictures, and there is no way to have it answer in text alone (**Verified** on Codex 0.178.0, also through CLIProxyAPI 7.2.99).

## Decision

**The live voice is only the bot's ears. The bar's page holds the microphone and a call straight to the service, and reads the words from it. The desktop app decides when they are worth asking about, and the model that sees the screen is asked again and again with the sentence so far, until it settles what to do.**

- **The call.** The page makes the offer, the server has Codex start the call with the account and address of its own home, and the answer goes back. From then on the sound goes from the page to the service, and the words come to the page, past the server. What the voice says is never played. Codex begins a turn of its own for each sentence, whatever its settings, and the server stops each one as it begins (380 of 380, and the calls went on).
- **Ears and eyes are chosen apart.** Any ChatGPT account signed in to the server can hear, whichever account the bot runs on. So a bot on Claude is heard live where there is a ChatGPT account too. An account that does not take a call within 12 s, or loses it, is passed over for the next, and the button names the one that took it.
- **Where nothing hears live**, or the call drops twice, the same open microphone is cut into phrases at each pause, and each is written down by dictation's provider, or by a Codex model that takes sound. It still takes no press, only longer. With neither, the person writes, and the bar says why.
- **When the model is asked** (`talk.ts`, in the app, with no network in it): at the name of something on the screen, at a word that takes back what came before it ("no, wait"), with enough new words when nothing runs, and once they stop. The names come from a conversation of the model's own beside the first, which reads each new picture before anyone speaks. They only ever say *when* to ask, and never where to click.
- **What the model is told**: all they said since the request began, and that they are STILL SPEAKING or STOPPED. It answers `listen` for as long as nothing is settled, or when they talk to someone else. Talk that asked for nothing leaves no trace. Once the bot acts on what they said, all it hears until that request ends is part of the request, and is kept with it for the bot to read.
- **What they say is not shown.** The bar's button shows that they are heard, and what the bot does shows that it understood. The owner tried it with the words on the bar, and it read as messages they were sending, where it is one thing that goes on.
- **What may run while they still speak** is held by the app, not by the prompt: a plain left click, `move`, `scroll`, typing, `erase`, what is drawn, and a question. Keys, `fill`, drags and every other click wait until they stopped, and are not done if they went on to say more: Enter sends, a shortcut can do anything, and `fill` empties a field that may hold what they wrote. An act whose words were taken back is not done, or stops.
- **Dictation is written as it is spoken.** The model types what they said so far but for the last word, which may not be whole, and goes on from there. When they take something back, `erase` takes the end of what the bot itself typed, and the right words follow. The app compares the text with what it typed last, and erases nothing else (`not-typed`). A request they typed was whole when it was sent, so it goes on while they talk.
- **What the bot asks before, it asks before even when they said exactly that**: spending, sending to someone, deleting, installing, changing an account. A name heard wrong would delete the wrong thing. Only a click says yes, and one yes is for one time: when the screen is slow to show it, the bot waits and says so rather than do it again. A yes said aloud does not. What they say while a question shows takes it down for the moment the model needs to read it, and it comes back unless they changed what they want.
- **The microphone starts on** with the bot, which the first yes says. Its button on the bar shows that it hears, and whom the sound goes to. Turned off, it stays off the next time. It closes by itself after five minutes with no words, however loud the room is, when the screen locks or the computer sleeps, and with the bar. Closed with nobody there, only the person or the next run opens it again. A call it lets go is ended at the service too, by `session.close`: stopping only Codex's side left it listening. The page does that, so as the bar closes its windows hide at once, and the page has up to a second more to end the call.

## Costs

- **It answers seconds after a word, not at once.** A word is known about 1 s after it is said, and the model needs another to answer. On 2026-12-23 the whole app heard three recorded requests in Portuguese through a proxy, on one ChatGPT account for the voice and `gpt-6.1-terra`: in two runs, the click came 2.7 to 3.5 s after the word that decided it, one of them corrected in the middle of the sentence. With Claude Sonnet 5.6 and the same arrivals, outside the app, the command came after 2.1 s (median of 15, from 1.4 to 2.8), and then the pointer travels.
- **Everything said in the room goes to OpenAI** while the microphone is on, also when the bot runs on Claude. The consent, the bar and [Security](../architecture/security.md#a-bot-on-the-screen) say so.
- **It hears words, not tone**, and hears some wrong: 1.7 % to 11 % of the words of synthetic Portuguese, the more with noise in the room. "Clica" often comes as "Fica", and a person's name as another's. The model is told that words may be wrong, and the question before what matters is there for the rest.
- **A pause before a correction is too late.** "Orders", a second and a half of silence, and "no, Customers" opens Orders first, then Customers.
- **It asks the model far more often**: several times a sentence, most of them cut short.
- **What the open microphone takes of the plan is not known.** The service counts the time of the call, silence included, and through a proxy Codex cannot say what is left. That is why it closes by itself.
- **It stands on what Codex calls experimental.** All of it is in `packages/screen-models/src/ears.ts`. A Codex without it, or a proxy that does not know the call, is what the phrases are for.
- **The address of the call's side line.** Codex keeps a line of its own beside the call, which goes to OpenAI unless it is told another address, and would take a proxy's key there. The driver gives it the provider's address, and an account whose provider names none has no ears.

## Rejected

- **The live voice as the whole bot.** It sees no picture, and its own answers are speech.
- **The sound through the server.** It adds a trip each way, and the server would have to carry WebRTC. The page has it already.
- **A second conversation of the model that takes turns with the first**, so that one is always free to be asked. It was no quicker (2.10 s against 2.07 s), and holds twice as much.
- **Cutting a reply at every new word.** None would ever end. Only a new name or a take-back cuts one, and no more than twice in a row.
- **A key held down to speak.** The operator's hands are on what they are doing.
