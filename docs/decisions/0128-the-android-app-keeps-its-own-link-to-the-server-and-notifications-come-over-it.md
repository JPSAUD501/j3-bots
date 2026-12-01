# 0128: The Android app keeps its own link to the server, and notifications come over it

**Status:** Accepted for 0.19, amended by [0147](0147-a-phones-notifications-read-like-a-messaging-apps.md). Supersedes [0014](0014-push-goes-through-a-push-sender.md). Answers [open question 4](../open-questions.md#4-how-do-notifications-reach-a-phone-while-the-app-is-closed) for Android; its battery cost is still to be measured there.

## Context

A phone with the app closed has no socket open to the server. Decision 0014 sent its notifications through Expo's push service, which hands each one to Google's or Apple's. That needs credentials tied to the published app: an Expo project, and on Android a Firebase project, which belong to whoever publishes the build. The project holds neither, so no release build ever turned push on, and push was never tried on a device. It would also have put Expo, and Google or Apple, in the path of every notification, which sees its title and body.

J3 Bots runs on the person's own machine and subscriptions ([vision](../vision.md)), so its notifications should need no key, no backend and no third party of the project's: the person's phone and the person's server, nothing between them.

## Decision

**On Android, the app keeps a link of its own to its server, a WebSocket held open by a foreground service, and the server sends the phone's notifications over it. No push service, no Firebase, no key or backend of the project's.** The setting is "Phone" in Settings (pt-BR "Celular"), and while it is on the link stays up: there is no schedule, network or Wi-Fi rule for it.

### The link

- **Where.** `GET /api/phone/link` (`HTTP_PATHS.phoneLink`), upgraded to a WebSocket, with the device's own token as a bearer credential, as every client socket has. A revoked or unknown token is refused with 401 before the upgrade.
- **What is said, as JSON text** (`PhoneClientFrame`, `PhoneServerFrame` in `packages/contracts`). The phone says `hello` first, with the link's version (`PHONE_LINK_PROTOCOL_VERSION`, 1) and the language the app shows, which the server words its notifications in; a later `hello` changes the language. It says `ping` every `PHONE_PING_SECONDS` (180), `received` with a notification's id once it has shown it, and `bye` when the person turns the link off. The server answers `pong` to each ping and sends `notify`: one notification, its title, its body, its kind (which names its Android channel) and what a tap opens (the device it was sent to, the conversation or room, the entry).
- **How it closes** (`PHONE_CLOSE_CODES`). `revoked` (4401): the device was revoked while the link was open; the phone forgets the link and the notifications it showed. `version` (4426): the phone's `hello` named another version of the link than the server's; the phone stops dialing until the app updates or starts again. `replaced` (4409): a newer link of the same device took its place. `silent` (4408): nothing came for `PHONE_SILENCE_SECONDS` (1200). `invalid` (1008): the first frame was not a `hello`, or none came within 30 seconds. A `bye` deletes what the server kept of the link and closes with 1000.
- **One link per device.** The server keeps what it knows of each phone's link (table `phone_links`, migration 0080): its language, when it was linked and when it was last heard from. A device's newer link replaces the older. The Devices list shows each phone's link, connected now or out of reach since when, and the bot tool `phone_status` gives the same to a bot.

### Notifications over it

- **Who is told.** A device with a link is told over it (`Recipients.phones`), with its app open or not, since [0147](0147-a-phones-notifications-read-like-a-messaging-apps.md); a device without one is told on its sockets. An entry in view, or sent while the operator has notifications off, notifies neither.
- **Kept until received.** Each notification to a phone is written in the transaction that adds its entry (table `phone_deliveries`), with its words with and without a preview, and kept until the phone says `received` or an hour has passed. It is sent once on each link it finds open, so a phone that was out of reach gets it as soon as it connects again, within the hour. The settings are read as it is sent: with previews turned off since, it goes with the fixed sentence; with notifications turned off, nothing is sent and nothing is kept.
- **Shown once.** The phone shows each notification under its entry, so one sent again, as on a new link before `received` arrived, takes the place of the one still shown.

### The phone

- **A foreground service** (`modules/phone-link`, type `remoteMessaging`) holds the socket on a thread of its own. Android requires it to show an ongoing notification. It is discreet: a silent, minimum-importance channel, titled "J3 Bots connected" (or "connecting…"), and a tap opens the app.
- **Staying up.** It pings on an alarm that may wake the phone while it dozes, delivered to a receiver that hands it to the running service, so a ping never asks Android to start a foreground service, which it may refuse from an alarm; it holds the phone awake only until the pong, and a ping unanswered in 20 seconds counts the link as gone. Until the service has read its config, as it starts, nothing dials. A link that drops is dialed again at once when a network comes up, and otherwise after a wait that doubles up to five minutes. It starts again after the phone restarts and after the app updates, with no JavaScript running.
- **The battery.** Android may still pause the service to save battery. The Phone page asks the person to exempt the app from battery optimization, and names the extra step a Samsung, Xiaomi or Motorola phone asks for (**Assumed**: the steps are what those makers document, not tried on each).
- **The token.** The service keeps what it needs to dial, the server's origin and the device token, in the app's private storage, the token encrypted with a key in the Android Keystore that never leaves the phone. Any failure of the Keystore, some makers' own runtime exceptions included, is a token that cannot be read: the link stays off, and the Phone page offers to reconnect.
- **Turning it off** forgets the config at once, and nothing more shows. The goodbye is kept, with the token it needs, until the server hears it: on the link that is up, or, offline, from a job that runs once a network can carry it, after a restart too, since until then the server keeps the phone's notifications and counts it as reachable.
- **Taps** open the app on its own link (`open/notification/<device>/conversation/<bot>` or `…/room/<room>`), which opens the conversation or room only while the app still follows the pairing it was sent to and the roster lists it.

### iOS

iOS has no such service: an app the person left is suspended, and only Apple's push service can wake it. The iOS app gets no notifications while it is closed, until a decision says otherwise.

### Later

The link is a channel between the phone and its server, not a notification pipe alone: its frames are tagged, a phone passes over a frame it does not know, and its version can move. A bot uses the phone's calendar, contacts, photos, location and clipboard over it ([0130](0130-a-bot-uses-the-phone-over-its-link-with-what-the-person-turns-on-there.md)); anything else a bot does with the phone is decided when it comes.

## Costs

- **A notification in the shade, all the time.** Android shows the service's ongoing notification for as long as the link is on. It is made as quiet as Android allows.
- **The battery.** The phone holds a socket and wakes every three minutes, or as rarely as every nine while it dozes, which Android allows an alarm no more often. What that costs on a real phone over a day is **not measured yet** (pending; **Assumed** small until it is), and a maker's battery saver can end the link regardless.
- **Reach.** A phone reaches its server only where the server can be reached from: a server on a private network gets no notifications to a phone outside it.
- **Nothing on iOS** while the app is closed.
- **Up to an hour.** A phone out of reach for longer gets none of what was said meanwhile; the roster shows it unread.

## Rejected

**Expo's push service** (decision 0014). It needs an Expo project and a Firebase project the publisher holds, which the project does not, and puts Expo and Google in the path of every notification.

**Firebase Cloud Messaging directly.** The same credentials on every server, where anyone could read them out, and Google in the path.

**UnifiedPush.** No Google, but a distributor app on the phone and a push server between, which the person would have to run or trust.

**A relay the project runs.** A backend of the project's, with its cost, its operations, and a view of every notification.

**A link only on the home Wi-Fi.** Simpler on the battery, but the phone would miss notifications whenever it is away from home, where they matter most.
