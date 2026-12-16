# Decision records

A record exists for a decision that would be expensive to reverse. Each one states the context, the decision, what it costs, and what was rejected.

**Accepted** records are settled. **Proposed** records are recommendations waiting for the project owner. A **Superseded** record says what it decided, why it was dropped, and which record replaced it.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-t3-code-as-unmodified-engine.md) | T3 Code is the engine, used unmodified | Accepted |
| [0002](0002-single-server-between-clients-and-engine.md) | One server sits between clients and the engine | Accepted |
| [0003](0003-conversation-is-not-session.md) | Conversations belong to J3 Bots, sessions to the engine | Accepted |
| [0004](0004-speech-is-a-tool.md) | Speech is a tool | Accepted |
| [0005](0005-j3-bots-owns-wakes.md) | J3 Bots owns scheduling and routing | Accepted |
| [0006](0006-memory-is-files.md) | Memory is files | Accepted |
| [0007](0007-client-and-server-stack.md) | Client and server stack | Accepted |
| [0008](0008-license.md) | License: AGPL-3.0-or-later with an app-store permission, contributions signed off | Accepted |
| [0009](0009-a-wake-is-sent-at-most-once.md) | A wake is sent at most once, and uncertainty fails visibly | Accepted |
| [0010](0010-workers-reconcile-durable-state.md) | The turn machinery's workers reconcile durable state | Accepted |
| [0011](0011-a-room-runs-one-turn-at-a-time.md) | A room runs one turn at a time | Superseded by [0040](0040-the-members-of-a-room-run-in-parallel.md) |
| [0012](0012-desktop-reaches-the-server-directly.md) | The desktop renders the bundled web build and calls the server from its own origin | Accepted |
| [0013](0013-background-work-belongs-to-the-turn-that-started-it.md) | Background work belongs to the turn that started it | Accepted |
| [0014](0014-push-goes-through-a-push-sender.md) | Push goes through a push sender, and Expo's service is the first | Superseded by [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md) |
| [0015](0015-a-release-is-a-self-contained-archive.md) | A release is self-contained: an archive per Linux architecture, and a server runtime in each desktop package | Accepted |
| [0016](0016-an-update-keeps-a-snapshot-to-roll-back-to.md) | An update keeps a snapshot to roll back to | Accepted |
| [0017](0017-the-android-app-is-a-signed-apk-on-the-release.md) | The Android app is an APK on the release, signed with the project's key | Accepted |
| [0018](0018-the-interface-follows-pips.md) | The interface follows Pips: lively bots on quiet chrome | Accepted; its motion rules amended by [0052](0052-motion-follows-palco.md) |
| [0019](0019-codex-runs-with-a-home-of-its-own.md) | Codex runs with a home folder of its own; the commands it runs keep the user's | Accepted |
| [0020](0020-the-local-desktop-gets-its-device-through-the-admin-channel.md) | The local desktop gets its device through the admin channel, never over TCP | Accepted |
| [0021](0021-a-missed-routine-runs-only-while-it-is-nearer-than-the-next.md) | A missed routine runs only while it is nearer than the next run | Accepted |
| [0022](0022-the-operator-arranges-the-roster-in-sections.md) | The operator arranges the roster in sections the server keeps | Accepted |
| [0023](0023-a-bot-template-is-a-file.md) | A bot template is a file, built and imported by the server | Accepted |
| [0024](0024-the-local-server-is-a-supervised-child-of-the-app.md) | The local-mode server is a supervised child of the app | Accepted |
| [0025](0025-a-file-stands-where-the-operator-placed-it.md) | A file stands where the operator placed it, as a mark in the draft's text | Accepted |
| [0026](0026-a-bot-uses-connected-services-through-j3-bots.md) | A bot uses connected services through J3 Bots, which holds the sign-in | Accepted; "the operator connects, a bot only suggests" superseded by [0049](0049-the-bots-manage-mcp-servers-and-skills.md) |
| [0027](0027-connector-tools-reach-a-bot-through-the-j3-bridge.md) | Connector tools reach a bot through the `j3` bridge, under the bot's permission mode | Accepted |
| [0028](0028-one-secret-store-for-logins-and-connector-secrets.md) | One secret store for logins and connector secrets | Superseded by [0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md) |
| [0029](0029-the-vault-key-comes-from-a-master-password-held-in-memory.md) | The vault's key comes from a master password, held in memory | Superseded by [0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md) |
| [0030](0030-a-visual-is-part-of-say.md) | A visual is part of `say`, drawn by J3 Bots' clients in a sandbox | Accepted |
| [0031](0031-a-release-is-signed-and-a-nightly-is-a-pre-release-of-the-next-patch.md) | A release is signed, and a nightly is a pre-release of the next patch | Accepted |
| [0032](0032-updates-are-served-outside-the-protocol.md) | Updates are served outside the protocol, and offer only a signed, newer release | Accepted; fields added as [0051](0051-an-update-asks-in-front-and-goes-server-first.md) says |
| [0033](0033-a-client-update-runs-in-a-transient-unit.md) | A client's update runs in a transient unit, and the home records how it ended | Accepted |
| [0034](0034-the-desktop-app-installs-only-a-signed-download.md) | The desktop app installs only a download its release signed | Accepted |
| [0035](0035-the-android-app-installs-its-update-through-a-session.md) | The Android app installs its own update through an installer session, after checking it | Accepted |
| [0036](0036-phone-access-restarts-the-local-server-on-the-network.md) | Phone access restarts the local server on the network, under the server's own `lan` rules | Accepted |
| [0037](0037-the-server-types-a-saved-login-into-the-bots-tab.md) | The server types a saved login into the bot's tab, unattended | Accepted; its fill moves into J3 Bots' own browser with [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md) |
| [0038](0038-a-teammate-conversation-is-a-view-of-teammate-messages.md) | A teammate conversation is a view of the teammate messages that already exist | Accepted |
| [0039](0039-a-room-has-no-host.md) | A room has no host, and a message for nobody wakes everyone | Accepted; its loop guard superseded by [0042](0042-a-room-counts-rounds.md) |
| [0040](0040-the-members-of-a-room-run-in-parallel.md) | The members of a room run in parallel | Accepted |
| [0041](0041-the-apps-update-themselves-when-they-start.md) | The apps update themselves when they start | Replaced for the desktop app by [0121](0121-an-update-waits-for-the-persons-restart-on-one-channel.md); a version found while the app runs follows [0051](0051-an-update-asks-in-front-and-goes-server-first.md) |
| [0042](0042-a-room-counts-rounds.md) | A room counts rounds, not messages | Accepted |
| [0043](0043-a-bot-reads-its-rooms-from-anywhere-and-posts-there-only-on-what-it-has-seen.md) | A bot reads its rooms from anywhere, and posts there only on what it has seen | Accepted |
| [0044](0044-j3-bots-installs-and-updates-the-harnesses.md) | J3 Bots installs and updates the harnesses | Accepted |
| [0045](0045-j3-bots-keeps-its-own-copies-of-the-harnesses.md) | J3 Bots keeps its own copies of the harnesses, checked against the makers' checksums | Accepted |
| [0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md) | Secrets: the operator types, a bot uses a reference | Accepted |
| [0047](0047-j3-bots-is-a-complete-mcp-host-at-the-current-specification.md) | J3 Bots is a complete MCP host at the current specification | Accepted |
| [0048](0048-a-servers-interface-runs-isolated-in-j3-bots-clients.md) | A server's interface runs isolated in J3 Bots' clients | Accepted; where an app shows and what it may tell its bot amended by [0093](0093-a-connectors-app-is-part-of-the-bots-reply.md) |
| [0049](0049-the-bots-manage-mcp-servers-and-skills.md) | The bots manage MCP servers and skills | Accepted |
| [0050](0050-bots-and-rooms-are-visible-or-hidden-and-the-operators-choice-wins.md) | Bots and rooms are visible or hidden, and the operator's choice wins | Accepted, amended by 0101 |
| [0051](0051-an-update-asks-in-front-and-goes-server-first.md) | An update asks in front of the app, and goes server first, then the client | Accepted; amended by [0158](0158-updates-come-by-themselves-while-no-one-is-at-work.md) |
| [0052](0052-motion-follows-palco.md) | Motion follows Palco: a stage for entrances, and motion that carries on | Accepted; the first run's steps, lights and finale amended by [0065](0065-the-first-run-tells-what-j3-bots-is-before-it-asks.md); the browser's chrome by [0172](0172-the-browsers-chrome-moves-as-chromes.md) |
| [0055](0055-a-delegated-report-goes-back-to-its-audience.md) | A delegated task's report goes back to the audience that delegated it | Accepted |
| [0062](0062-a-home-moves-as-an-export.md) | A home moves as an export: secrets sealed under a passphrase, sessions left behind | Accepted |
| [0064](0064-the-harnesses-install-as-the-server-starts-and-fail-with-the-true-reason.md) | The harnesses install as the server starts, and fail with the true reason | Accepted |
| [0065](0065-the-first-run-tells-what-j3-bots-is-before-it-asks.md) | The first run tells what J3 Bots is before it asks, in a light drawn as light | Accepted |
| [0066](0066-connecting-an-ai-is-picking-the-account-you-have.md) | Connecting an AI is picking the account you have | Accepted; its question and drawn steps replaced by [0085](0085-signing-in-is-one-row-and-the-browser-opens-by-itself.md) |
| [0067](0067-a-first-contact-is-a-paced-hello-not-a-setup.md) | A bot's first contact is a hello in a few paced messages, not a setup | Accepted |
| [0068](0068-settings-lists-what-the-bots-added.md) | Settings lists what the bots added, and adds nothing itself | Accepted, amended by 0116 |
| [0069](0069-quick-access-is-a-second-window-on-the-primary-bots-conversation.md) | Quick access is a second window on the primary bot's conversation | Accepted |
| [0070](0070-a-turns-plan-and-its-little-ones-are-its-work.md) | A turn's plan and its little ones are its work, shown only to its audience | Accepted |
| [0071](0071-a-bot-splits-into-little-ones-under-its-face-and-its-plan-is-a-quiet-card.md) | A bot splits into little ones under its face, and its plan is a quiet card | Accepted; what a turn that is over draws amended by [0095](0095-little-ones-a-turn-handed-off-stay-until-they-are-home.md) |
| [0072](0072-errors-say-what-to-do-force-stop-and-whole-questions.md) | Errors say what to do, Stop can be forced, and questions arrive whole | Accepted |
| [0073](0073-a-suggested-reply-follows-what-the-operator-saw.md) | A suggested reply follows what the operator saw, in the bot's own conversation only | Accepted |
| [0075](0075-a-bot-sends-a-picture-as-a-photo-and-shows-what-it-looked-at-in-its-work.md) | A bot sends a picture as a photo, and shows an image it looked at in that step of its work | Accepted |
| [0076](0076-the-brand-mark-is-j3-with-a-bots-light.md) | The brand mark is "j3", with a bot's light on | Superseded by [0190](0190-the-app-icon-is-a-pair-of-bots-arriving-and-j3-browsers-a-window-they-peek-into.md) |
| [0077](0077-the-engine-moves-to-t3-code-0-1-13-and-no-older-engine-starts-on-its-data.md) | The engine moves to T3 Code 0.1.13, and no older engine starts on its data | Accepted |
| [0078](0078-documents-open-in-a-viewer-of-the-apps-own.md) | Documents open in a viewer of the app's own, read on the client | Accepted |
| [0079](0079-quick-access-brings-the-window-the-operator-was-in.md) | Quick access brings the window the operator was in | Accepted |
| [0080](0080-a-routines-steps-are-each-bots-own-turns-driven-by-j3-bots.md) | A routine's steps are each bot's own turns, driven by J3 Bots | Accepted |
| [0081](0081-one-secret-card-asks-for-every-value-at-once.md) | One secret card asks for every value a request needs, at once | Accepted |
| [0082](0082-a-bots-effort-sits-beside-its-model-and-the-default-is-the-harnesss-own.md) | A bot's effort sits beside its model, and the default is the harness's own | Accepted |
| [0083](0083-only-the-engine-notices-a-person-can-act-on-show.md) | Only the engine notices a person can act on show | Accepted |
| [0084](0084-reactions-are-a-quiet-signal.md) | Reactions are a quiet signal, owned by J3 Bots | Accepted |
| [0085](0085-signing-in-is-one-row-and-the-browser-opens-by-itself.md) | Signing in is one row, and the browser opens by itself | Accepted |
| [0086](0086-code-stays-only-for-the-current-release-a-rollback-and-protocol-11.md) | Code stays only for the current release, a rollback to the one before, and the clients of its protocol | Accepted |
| [0088](0088-a-connectors-events-wake-a-bot-through-a-routine.md) | A connector's events wake a bot through a routine | Accepted |
| [0089](0089-a-connectors-skills-load-through-j3-tools.md) | A connector's skills load through J3 Bots' own tools | Accepted |
| [0090](0090-a-connector-signs-in-as-a-service-with-credentials-the-operator-gives.md) | A connector signs in as a service, with credentials the operator gives | Accepted |
| [0091](0091-a-share-goes-straight-to-a-bot-and-a-widget-keeps-one-in-sight.md) | A share goes straight to a bot, and a widget keeps one in sight | Accepted |
| [0092](0092-a-mention-in-a-bots-conversation-points-and-delivers-nothing.md) | A mention in a bot's conversation points, and delivers nothing | Accepted |
| [0093](0093-a-connectors-app-is-part-of-the-bots-reply.md) | A connector's app is part of the bot's reply, in every display mode, and tells its bot what it shows | Accepted |
| [0094](0094-a-message-quotes-messages-a-reply-whole-a-quote-a-passage.md) | A message quotes messages: a reply whole, a quote a passage | Accepted, amended by 0106, 0118 and 0135 |
| [0095](0095-little-ones-a-turn-handed-off-stay-until-they-are-home.md) | Little ones a turn handed off stay until they are home | Accepted |
| [0096](0096-dictation-goes-through-the-engines-speech-recognition-and-stays-on-the-operators-machines.md) | Dictation lands in the composer, through the J3 Bots server | Accepted; where speech becomes words amended by [0107](0107-dictation-goes-to-the-operators-cloud-provider-and-the-server-runs-no-speech-model.md) |
| [0097](0097-whats-new-ships-with-the-apps-and-follows-the-servers-version.md) | What's new ships with the apps, and follows the server's version | Accepted |
| [0098](0098-the-desktop-app-records-the-screen-for-a-bot.md) | The desktop app records the screen for a bot, as one zip a bot's AI can read | Accepted; its control, transcript and README amended by [0107](0107-dictation-goes-to-the-operators-cloud-provider-and-the-server-runs-no-speech-model.md) |
| [0099](0099-usage-data-is-the-servers-typed-and-on-until-turned-off.md) | Usage data is the server's, typed, and on until the operator turns it off | Accepted |
| [0100](0100-a-diagnostics-zip-holds-what-the-server-knows-and-nothing-of-the-person.md) | A diagnostics zip holds what the server knows, and nothing of the person | Accepted |
| [0101](0101-a-bot-is-its-name-and-its-title-and-a-helper-waits-behind-the-scenes.md) | A bot is its name and its title, and a helper waits behind the scenes | Accepted; its required title superseded by [0150](0150-a-bots-title-is-recommended-never-required.md) |
| [0102](0102-a-bots-card-opens-from-its-face-and-name.md) | A bot's card opens from its face and name | Accepted |
| [0103](0103-a-room-of-bots-only-is-read-and-never-written-by-the-operator.md) | A room of bots only is read, never written, by the operator | Accepted |
| [0104](0104-a-theme-is-data-two-colors-and-the-person-applies-it.md) | A theme is data, made from two colors, and the person applies it | Accepted, amended by [0149](0149-the-persons-look-is-one-kept-by-the-server.md) |
| [0105](0105-the-web-client-loads-what-a-window-shows-and-ci-holds-it-to-a-budget.md) | The web client loads what a window shows, and CI holds it and a turn's traffic to a budget | Accepted; its uncompressed socket superseded by [0154](0154-the-rpc-socket-deflates-each-message-on-its-own.md) |
| [0106](0106-quotes-sit-in-the-field-and-nothing-sits-under-it.md) | Quotes sit in the field, a passage takes a comment, and nothing sits under the field | Accepted, amended by 0118 |
| [0107](0107-dictation-goes-to-the-operators-cloud-provider-and-the-server-runs-no-speech-model.md) | Dictation goes to the operator's cloud provider, and the server runs no speech model | Accepted |
| [0108](0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md) | The operator sets up each AI account, and picks a bot's model as in T3 Code | Accepted |
| [0109](0109-a-new-bot-can-browse-the-web-and-the-operator-turns-it-off.md) | A new bot can browse the web, and the operator turns it off | Accepted; its browser is J3 Bots' own from [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md) |
| [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md) | J3 Bots runs its own browsers, and the engine's is off | Accepted for 0.16; its hosts' identity is [0112](0112-j3s-browsers-say-what-they-are.md)'s, where the desktop's browser shows [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md)'s, the server browser's profile [0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md)'s, and private browsing is windows from [0169](0169-private-browsing-is-a-window-as-in-chrome.md); the desktop's plays protected video from [0177](0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md) |
| [0111](0111-the-bots-pointer-moves-on-a-model-taken-from-cursor-motion.md) | The bot's pointer moves on a model taken from cursor-motion | Accepted for 0.17 |
| [0112](0112-j3s-browsers-say-what-they-are.md) | J3's browsers say what they are | Accepted for 0.17; where its sign-in tab opens is [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md)'s, and the desktop browser's agent [0151](0151-the-desktops-browser-names-itself-as-chromium-does.md)'s |
| [0113](0113-the-persons-bookmarks-are-the-servers-and-a-bot-adds-only-to-its-own-folder.md) | The person's bookmarks are the server's, and a bot adds only to its own folder | Accepted for 0.17 |
| [0114](0114-the-persons-logins-are-secrets-saved-for-them.md) | The person's logins are secrets, saved for them | Accepted for 0.17 |
| [0115](0115-what-a-page-may-have-and-never-while-a-bot-drives-it.md) | What a page may have, and never while a bot drives it | Accepted for 0.17 |
| [0116](0116-settings-connects-the-persons-own-t3-code.md) | Settings connects the person's own T3 Code | Accepted for 0.17 |
| [0117](0117-reach-from-anywhere-through-tailscale-serve.md) | Reaching the bots from anywhere goes through the operator's own Tailscale Serve | Accepted for 0.17 |
| [0118](0118-a-quoted-passage-stands-where-it-was-put.md) | A quoted passage stands where it was put in the message | Accepted for 0.17 |
| [0119](0119-a-teammate-carries-the-operators-request.md) | A teammate carries the operator's request, and any bot changes a teammate's look | Accepted for 0.18 |
| [0120](0120-conversations-the-operator-is-not-in-wait-behind-the-scenes.md) | Conversations the operator is not in wait behind the scenes | Accepted for 0.18 |
| [0121](0121-an-update-waits-for-the-persons-restart-on-one-channel.md) | A desktop update waits for the operator's restart, and the apps follow their server's channel | Accepted for 0.18; amended by [0158](0158-updates-come-by-themselves-while-no-one-is-at-work.md) |
| [0122](0122-an-ai-accounts-variables-and-models-are-the-operators-and-j3-bots-checks-the-accounts-itself.md) | An AI account's variables and models are the operator's, and J3 Bots checks the accounts itself | Accepted for 0.18; Advanced's background compaction added by [0191](0191-the-engine-moves-to-t3-code-0-1-16-and-bots-compact-in-the-background.md) |
| [0123](0123-a-page-asked-about-stands-where-it-was-put.md) | A page asked about stands where it was put in the message | Accepted for 0.18 |
| [0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md) | A release's notes are one typed file, with pictures and clips, that opens after an update | Accepted for 0.19; amended by [0158](0158-updates-come-by-themselves-while-no-one-is-at-work.md) |
| [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md) | The browser is its own window, and its way in is in the sidebar | Accepted for 0.19; its one window has become as many as the person opens in [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md) |
| [0126](0126-j3-browsers-icon-is-the-mark-with-a-bots-pointer.md) | J3 Browser's icon is the mark with a bot's pointer over it | Superseded by [0190](0190-the-app-icon-is-a-pair-of-bots-arriving-and-j3-browsers-a-window-they-peek-into.md) |
| [0127](0127-a-routine-watches-a-part-of-a-page-and-runs-when-it-changes.md) | A routine watches a part of a page, and runs when it changes | Accepted for 0.19 |
| [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md) | The Android app keeps its own link to the server, and notifications come over it | Accepted for 0.19, amended by [0147](0147-a-phones-notifications-read-like-a-messaging-apps.md) |
| [0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md) | J3's browsers run extensions, and uBlock Origin Lite comes with them | Accepted for 0.19; the Chrome Web Store in 0.20; never in a private window, [0169](0169-private-browsing-is-a-window-as-in-chrome.md) |
| [0130](0130-a-bot-uses-the-phone-over-its-link-with-what-the-person-turns-on-there.md) | A bot uses the phone over its link, with what the person turns on there | Accepted for 0.19; its switches and its bots superseded by [0148](0148-links-are-on-by-default-for-every-bot.md) |
| [0131](0131-a-bot-app-is-the-persons-made-by-a-bot-with-typed-data-every-bot-shares.md) | A bot app is the person's, made by a bot, with typed data every bot shares | Accepted for 0.19 |
| [0132](0132-the-pinned-strip-is-the-persons-and-their-bots-arrange-it.md) | The Pinned strip is the person's, and their bots arrange it | Accepted for 0.19 |
| [0133](0133-a-bots-telegram-chat-is-a-conversation-of-its-own-that-the-apps-only-read.md) | A bot's Telegram chat is a conversation of its own, which the apps only read | Accepted for 0.20 |
| [0134](0134-telegram-links-through-the-operators-own-hub-and-the-linked-account-is-a-device.md) | Telegram links through the operator's own hub, and the linked account is a device | Accepted for 0.20, setup revised for 0.21, narrowed by 0136 |
| [0135](0135-a-message-from-telegram-goes-on-in-the-app-as-a-reply.md) | A message from Telegram goes on in the app as a reply | Accepted for 0.20 |
| [0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md) | A Mini App acts for the one bot whose Telegram bot opened it | Accepted for 0.20 |
| [0137](0137-a-bots-telegram-widget-is-a-fixed-template-with-the-bots-data.md) | A bot's Telegram widget is a fixed template with the bot's data | Accepted for 0.20 |
| [0138](0138-a-browser-batch-runs-each-step-through-its-own-tool.md) | A browser batch runs each step through its own tool | Accepted for 0.21 |
| [0139](0139-an-app-is-set-up-from-the-web-with-a-link-it-asks-about.md) | An app is set up from the web with a link it asks about | Accepted for 0.21 |
| [0140](0140-a-little-ones-history-is-readable-not-a-conversation.md) | A little one's history is readable, not a conversation | Accepted for 0.21 |
| [0141](0141-the-persons-own-chrome-shares-chosen-sites-through-an-extension-the-desktop-relays.md) | The person's own Chrome shares the sites they choose, through an extension the desktop app relays | Accepted for 0.21; its host is the app in relay mode from [0177](0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md) |
| [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md) | The desktop's browser has windows, each with its own tabs | Accepted for 0.21; a window is shared or private from [0169](0169-private-browsing-is-a-window-as-in-chrome.md) |
| [0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md) | A bot uses a computer over the desktop app's link, with the bots the person picks there | Accepted for 0.21; its switch that starts off, its bots and its folders superseded by [0148](0148-links-are-on-by-default-for-every-bot.md) |
| [0144](0144-the-persons-addresses-are-secrets-filled-from-a-list-under-the-field.md) | The person's addresses are secrets, filled from a list under the field | Accepted for 0.21 |
| [0145](0145-a-page-that-asks-for-a-passkey-is-seen-and-never-left-hanging.md) | A page that asks for a passkey is seen, and never left hanging | Accepted for 0.22 |
| [0146](0146-the-persons-cards-are-secrets-filled-after-they-confirm-and-only-where-chrome-would.md) | The person's cards are secrets, filled after they confirm, and only where Chrome would | Accepted for 0.21 |
| [0147](0147-a-phones-notifications-read-like-a-messaging-apps.md) | A phone's notifications read like a messaging app's | Accepted for 0.22 |
| [0148](0148-links-are-on-by-default-for-every-bot.md) | Links are on by default, for every bot | Accepted for 0.22 |
| [0149](0149-the-persons-look-is-one-kept-by-the-server.md) | The person's look is one, kept by the server | Accepted for 0.23 |
| [0150](0150-a-bots-title-is-recommended-never-required.md) | A bot's title is recommended, never required | Accepted for 0.22 |
| [0151](0151-the-desktops-browser-names-itself-as-chromium-does.md) | The desktop's browser names itself as Chromium does | Accepted for 0.22 |
| [0152](0152-a-bot-knows-where-each-message-was-sent-from.md) | A bot knows where each message was sent from | Accepted for 0.23 |
| [0153](0153-search-finds-what-was-said-from-an-index-the-database-keeps.md) | Search finds what was said, from an index the database keeps | Accepted for 0.23 |
| [0154](0154-the-rpc-socket-deflates-each-message-on-its-own.md) | The RPC socket deflates each message on its own | Accepted for 0.24 |
| [0155](0155-a-client-starts-from-a-copy-of-what-it-last-showed.md) | A client starts from a copy of what it last showed | Accepted for 0.24 |
| [0156](0156-the-server-makes-a-photos-preview-in-webassembly.md) | The server makes a photo's preview, in WebAssembly, and clients draw a photo from it | Accepted for 0.24 |
| [0157](0157-the-roster-resumes-from-a-version-of-the-servers-run.md) | The roster resumes from a version of the server's run | Accepted for 0.24 |
| [0158](0158-updates-come-by-themselves-while-no-one-is-at-work.md) | Updates come by themselves while no one is at work | Accepted for 0.25 |
| [0159](0159-a-site-that-asks-for-a-certificate-is-answered-by-the-person.md) | A site that asks for a certificate is answered by the person | Accepted for 0.26 |
| [0160](0160-the-person-may-go-past-a-certificate-error-and-a-bot-never-does.md) | The person may go past a certificate error, and a bot never does | Accepted for 0.26 |
| [0161](0161-the-desktops-browser-looks-names-up-securely-as-chrome-does.md) | The desktop's browser looks names up securely as Chrome does | Accepted for 0.26 |
| [0162](0162-a-site-that-asks-to-sign-in-over-http-asks-the-person.md) | A site that asks to sign in over HTTP asks the person, and never a bot | Accepted for 0.26 |
| [0163](0163-the-address-bars-search-engines-are-the-computers.md) | The address bar's search engines are the computer's | Accepted for 0.26 |
| [0164](0164-what-is-typed-goes-to-the-engine-only-as-chrome-sends-it.md) | What is typed goes to the engine only as Chrome sends it | Accepted for 0.26 |
| [0165](0165-downloads-are-warned-by-type-and-connection-not-by-reputation.md) | Downloads are warned by type and connection, not by reputation | Accepted for 0.26 |
| [0166](0166-a-link-for-another-app-opens-only-as-the-person-says.md) | A link for another app opens only as the person says, and files stay out of the tabs | Accepted for 0.26 |
| [0167](0167-the-browsers-bubbles-lie-over-the-live-page-in-views-of-their-own.md) | The browser's bubbles lie over the live page in views of their own | Accepted for 0.26 |
| [0168](0168-the-reading-list-is-the-servers-and-only-the-persons.md) | The reading list is the server's, and only the person's | Accepted for 0.26 |
| [0169](0169-private-browsing-is-a-window-as-in-chrome.md) | Private browsing is a window, as in Chrome | Accepted for 0.26 |
| [0170](0170-the-browser-has-no-profiles-and-no-guest-window.md) | The browser has no profiles and no guest window | Accepted for 0.26 |
| [0171](0171-the-persons-own-chrome-keeps-its-bookmarks-and-history-in-step-through-j3-link.md) | The person's own Chrome keeps its bookmarks and history in step through J3 Link | Accepted for 0.26 |
| [0172](0172-the-browsers-chrome-moves-as-chromes.md) | The browser's chrome moves as Chrome's | Accepted for 0.26 |
| [0173](0173-a-tab-comes-back-with-its-pages-to-go-back-to.md) | A tab comes back with its pages to go back to | Accepted for 0.26 |
| [0174](0174-saved-tab-groups-are-the-servers.md) | Saved tab groups are the server's, as the bookmarks are | Accepted for 0.26 |
| [0175](0175-a-site-installed-as-an-app-is-kept-on-the-device-and-shared-with-the-bots.md) | A site installed as an app is kept on the device, and its window is shared with the bots | Accepted for 0.26 |
| [0176](0176-the-persons-logins-are-checked-for-leaks-weak-and-reused-passwords.md) | The person's logins are checked for leaked, weak and reused passwords, as Chrome's Password Checkup does | Accepted for 0.26 |
| [0177](0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md) | The desktop's browser plays protected video, on castlabs' Electron | Accepted for 0.26 |
| [0178](0178-j3-runs-its-own-extensions-runtime.md) | J3 runs its own extensions runtime | Accepted for 0.26 |
| [0179](0179-an-extensions-shortcuts-are-chromes-and-the-persons-to-change.md) | An extension's shortcuts are Chrome's, and the person's to change | Accepted for 0.26 |
| [0180](0180-an-extensions-site-access-is-the-persons-through-a-narrowed-copy.md) | An extension's site access is the person's, through a narrowed copy | Accepted for 0.26 |
| [0181](0181-an-extensions-sync-storage-is-kept-on-the-device-in-its-local-store.md) | An extension's sync storage is kept on the device, in its local store | Accepted for 0.26 |
| [0182](0182-a-message-shows-whether-its-bot-read-it.md) | A message shows whether its bot read it | Accepted for 0.27 |
| [0183](0183-a-groups-chip-shows-the-bots-on-its-tabs-not-an-owner.md) | A group's chip shows the bots on its tabs, not an owner | Accepted for 0.27 |
| [0184](0184-a-bots-pointer-marks-its-target-and-says-what-it-will-do.md) | A bot's pointer marks its target and says what it will do | Accepted for 0.27 |
| [0185](0185-a-bots-request-for-help-is-done-in-its-own-tab.md) | A bot's request for help is done in its own tab | Accepted for 0.28 |
| [0186](0186-a-bots-details-show-what-it-does-and-keep-settings-a-page-away.md) | A bot's details show what it does, and keep its settings a page away | Accepted for 0.28 |
| [0187](0187-a-bots-work-reads-calm-and-a-settled-card-is-one-line.md) | A bot's work reads calm, and a settled card is one line | Accepted for 0.28 |
| [0188](0188-bots-put-together-by-hand-build-their-team-themselves.md) | Bots put together by hand build their team themselves | Accepted for 0.28 |
| [0189](0189-a-bots-face-carries-its-temperament-its-mood-and-its-work.md) | A bot's face carries its temperament, its mood and its work | Accepted for 0.28 |
| [0190](0190-the-app-icon-is-a-pair-of-bots-arriving-and-j3-browsers-a-window-they-peek-into.md) | The app icon is a pair of bots arriving, and J3 Browser's is a window they peek into | Accepted for 0.28 |
| [0191](0191-the-engine-moves-to-t3-code-0-1-16-and-bots-compact-in-the-background.md) | The engine moves to T3 Code 0.1.16, and bots compact in the background | Accepted for 0.29 |

When a decision is replaced, its record is rewritten to say what now holds and why the earlier choice was dropped.
