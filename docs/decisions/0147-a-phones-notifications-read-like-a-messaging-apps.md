# 0147: A phone's notifications read like a messaging app's

**Status:** Accepted for 0.22. Amends [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md).

## Context

Up to 0.21 a phone shows one notification for each entry that notifies, titled with the bot's name, with the app's icon and nothing to do but tap it. Three messages from one bot are three notifications, a notification stays on the phone after the conversation was read on the laptop, and answering means opening the app. A person used to a messaging app expects a conversation's messages together, with the face of who wrote them, a reply from the notification itself, and the notification gone once they read it anywhere.

Android has what such an app uses (`Notification.MessagingStyle`, a `Person` with an icon for each speaker, a conversation shortcut, a `RemoteInput` reply), and none of it needs a push service: the phone's link of [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md) already brings each notification from the person's server, with no third party in between. The service that shows them runs with no JavaScript, so it cannot draw a bot's face itself, and a bot may be made or changed while the app is closed.

Previews were off by default, because a notification can show where others see it. A conversation of fixed sentences ("Sent you a message", three times) is not a conversation, and the words only travel from the person's server to the person's devices over their own link.

## Decision

**A phone shows one notification for each conversation or room, holding its messages with the face and name of each bot that wrote them, with Reply and Mark as read, and takes it back once the conversation is read on any device. The server draws the faces, takes the replies over the link, and tells the phone of each read. Previews are on unless the operator chose them off.**

### The link

The link stays at version 1 (`PHONE_LINK_PROTOCOL_VERSION`). What is new is negotiated, so an app from before it gets what it always did:

- **Features.** The phone's `hello` names what it can do (`features`, `["messaging"]` for this), and the server answers every first `hello` with `welcome`, naming what it can do (`PHONE_LINK_FEATURES`). A phone that names none gets nothing new. An app from before passes over `welcome` and the fields it does not know (**Read**: the service dispatches on `type` and reads fields by name, `PhoneLinkService.kt` and `Notices.kt` at this branch's base).
- **Who wrote what.** To a phone with `messaging`, a `notify` about a bot's entry also names the bot (`from`: its id, name and the key of its face), and one about a message carries it (`message`: its place in the conversation, when it was written, the room it was said in with the room's face, and its words, at most 1,000 characters, `PHONE_MESSAGE_LENGTH`, only while previews are on).
- **Faces.** `GET /api/phone/faces/bot/<id>` and `…/room/<id>` (`HTTP_PATHS.phoneFaces`), for a paired device only, answer the face as a PNG of 432 px (`PHONE_FACE_SIZE`), an Android adaptive icon: a bot at rest, or a room's members in the picture its size gives (two overlapping, three in a triangle, four in a grid, and past four three and how many more, `roomPicture`), drawn by the server as the app's own shortcuts draw them, under an ETag that is the key a `notify` names, and 304 to a request that names it. The key changes with the look, and a room's with every member who joins or leaves, so the phone fetches a face once for each look.
- **Replies.** The phone says `reply` with a command id of its own, the conversation or room, the text, up to what a message may be (`PHONE_REPLY_LENGTH`), and the last message the notification showed (`readThrough`). The server sends it as a message the person wrote in the app, once for that command id however often the phone says it, marks the conversation read up to the message the phone showed, never past it, so one written meanwhile still reaches the phone unread, and answers `replied`, or `unsent` with why (`gone`, for a bot or room that is no more; `refused`, for one the server would not send). The phone keeps a reply until it hears one or the other, and says it again on each link. A reply or read the server takes after the phone was revoked is dropped.
- **Reads.** The phone says `read`, with the conversation or room and the place it was read up to, for Mark as read. The server moves the read mark as any device does.
- **Dismissals.** When a conversation's or room's read mark moves, on any device, the server drops what it still keeps for phones of its messages read, and sends each phone with `messaging` a `dismiss` with the place it was read up to, kept until the phone says `received` or for a day. The phone takes back what it shows of it up to there.

### Who is told

A phone whose link is on is told over its link, with its app open or not: what the phone shows then comes from one place, the service, which keeps a conversation's messages together and can take them back. A device without a link is told on its sockets, as before.

### Previews

Previews are on by default. A server that updates turns them on unless the operator ever saved them on: a receipt of a settings change that saved previews on means the operator chose, and whatever they are now stays. Off stays a choice the operator can make, in Settings → Notifications. With previews off, a phone still shows the bot's face and name, how many messages arrived, and Mark as read, without Reply, since the person cannot read what they would reply to.

On a locked phone the notification is private (`VISIBILITY_PRIVATE`), with a public version that says only "J3 Bots · N new messages": Android's own setting for the lock screen decides which shows there (**Assumed** until tried on a device).

### What stays as it was

- **Cards keep no actions.** A question, an approval, a credential request, a request for help in the browser and a connector's card open the app: answering one asks more than a line of text.
- **One notification per entry for everything but messages**, as before.

### Desktop and the web

- **The desktop app** replies from the notification on macOS and Windows, where Electron's notifications take a reply (`hasReply`), with Mark as read; Linux gets neither. A reply goes as a message sent from the app.
- **The web** shows one notification per conversation or room (its `tag`), with the face of the bot that wrote, and Mark as read where the browser has actions (Chromium), through the service worker, which hands it to an open window of the app, or opens the app on the conversation when none is. No inline reply: browsers have none.
- **Read up to what was shown.** A notification on a client's socket names its entry's place (`order`, optional, so protocol 11 stands), which a reply or Mark as read reads up to, never past. Against a server that sends none, the desktop and the web offer neither.
- **Taken back** once the roster says the conversation is read: the roster's `unread` flag already follows each read mark live, so no new event and no new protocol is needed.

## Costs

- **Words on more screens.** Everyone who never chose gets previews on, and a bot's words show on their phone and computer. The lock screen hides them only as Android's own setting says.
- **A guess at "never chose".** Receipts of settings changes are what tells a choice apart, and a home moved to another server by an export has none, so one that turned previews on and then off before the move gets them on again.
- **A larger frame from the phone.** A reply may be as long as a message, so a link takes a frame that long when it is a `reply`, where every other frame stays under 1,024 characters.
- **A face per look.** The phone fetches each face over HTTP, once for each look of each bot and room; the server keeps the last 64 drawn.

## Rejected

**Previews off by default, as before.** A messaging app's notification is its words; the words go only from the person's server to the person's own devices, over their own link, and the lock screen is the place others see, which Android's setting already covers.

**Web Push, and iOS while its app is closed.** Each needs a push service between the server and the device, Apple's for iOS. Its own decision, later.

**Bubbles.** Android's floating conversations need more of the app (an activity that shows one conversation) than this change; not in 0.22.

**Actions on cards.** An approval from the lock screen, or a yes to a routine's question, is a decision the person should take with the card in front of them.

**Firebase Cloud Messaging, UnifiedPush or a relay of the project's.** As in [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md): no key, no backend and no third party of the project's.

**A new event on the client sockets for reads.** The roster already carries each read mark live, so web and desktop take a notification back from it, and older apps and servers keep talking on protocol 11.

**Faces drawn on the phone.** The service that shows notifications runs with no JavaScript, and the drawing is TypeScript; a phone would need the app opened after each change of a bot's look.
