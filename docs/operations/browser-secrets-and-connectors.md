# A bot's browser, secrets and connectors

This page walks through the three things that reach outside the bot's own folder: a browser the bot works in, secrets you type for bots to use without reading them, and connectors to the services you use. It says what you do and what you see. What each part guards against is in [Security: the browser, secrets and connectors](../architecture/security.md#the-browser-secrets-and-connectors).

A new bot can use the browser, signed in nowhere until you sign in for it. Secrets and connectors are empty until you add them. A bot gets none of them by updating.

## Secrets

Secrets keep the logins and values you type for your bots, and what connectors need to reach their services, sealed on the server. There is no password to remember and nothing to unlock: they work from the moment the server starts.

### When a bot asks for one

A bot that needs a login or a key it doesn't have asks for it on a **card** in its conversation, and you get a notification. The card says which bot asks, the name it will be saved under, the site for a login, and the bot's note on why. You type the user name, the password and, if the site uses one, the one-time code key, or the single value, into masked fields. **Save** keeps it; **Decline** says no. Either way the bot is told, and carries on.

The bot never sees what you typed. It gets the secret's reference, such as `secret:github-work`, and uses it where its tools take one. Check that the site on the card is the one you mean: the server fills a login wherever that site's page asks for it.

By default, only the bot that asked may use what you save. **Let every bot use it**, on the card, widens it.

### Add one yourself

**Settings → Passwords and secrets → Add a secret**. Choose **Login** or **Value**, and give it a name: lower-case letters, digits, `-` and `_`, such as `weather-api`. A login has the exact sites it belongs to (up to ten, each a whole origin such as `https://accounts.example.com`, which does not cover `https://example.com`), the user name, the password and an optional one-time code key. Then choose which bots may use it; none, until you pick.

### See and change them

**Settings → Passwords and secrets** lists them without their values: each one's name, kind, which bots may use it and when one last used it. On a secret's page you can show a value (it hides again after 30 seconds, or when you leave), copy it, see the current one-time code, change which bots may use it, edit it and delete it. Each records when and on which device a value was last shown. Copy puts the value on your system's clipboard, which other apps can read.

On Android it is the same, on a screen for the list and one for each secret, and a copied value shows no preview. A one-time code key can be pasted, or read with the camera from the QR code the site shows.

### Password Checkup

At the top of **Settings → Passwords and secrets**, once you have a login, **Password Checkup** says how many problems it found among your logins, as Chrome's does. Its page lists them in three groups, each login leading to its page, where you edit it:

- **Compromised**: the password was found in a data breach. Change it on the site now.
- **Reused**: the same password is used on more than one site.
- **Weak**: the password is easy to guess.

It checks when you open it and a login hasn't been checked, when you press **Check again**, and on its own for a login you save or whose password you change. Reused and weak are worked out on the server alone. For compromised, the server sends [Have I Been Pwned](https://haveibeenpwned.com/Passwords)'s Pwned Passwords the first 5 characters of a hash of each password, which hundreds of breached passwords share, and looks for the rest of the hash in the answer itself: neither the password, its full hash, your user name nor the site leaves the server. When it can't reach the service, the page says how many passwords it couldn't check; none is called safe. To keep the server from asking the service at all, turn off **Warn you if passwords are exposed in a data breach** at the foot of the page: nothing is sent, from the checkup or after a sign-in, and compromised says it isn't checked, until you turn it on again. [Security: Password Checkup](../architecture/security.md#password-checkup) has the detail.

In the desktop app's browser, when you sign in with a password found in a breach, a dialog says **Change your password**; **Change password** opens the site's page for that in a new tab. Android doesn't show Password Checkup yet.

### A bot signs in with a login

- **A bot uses a login only if the login allows that bot**, and its browser is on.
- **The bot never sees the value.** It clicks the field on the page, then asks J3 Bots to fill it with the login by its reference. J3 Bots takes the page from the bot, checks that the page is one of the login's exact sites, types the value, presses Enter for a password, and hands the page back. You are not asked each time.
- **The work fold says what happened**: what was filled and where, and whether the form was sent; or refused and why (the page is not one of the login's sites, it is still loading, it is plain `http:`, the bot may not use the login, its browser is off).
- **What it can't check.** J3 Bots checks the page's address, not which field has the cursor, and not whether that field sits in a frame from another site. A bot that clicks the wrong field on the right site, by mistake or because a page talked it into it, can end up with the password in a place it can read. And every bot can run scripts in its pages, so a bot a login allows can read back a value it filled: that was accepted to keep page scripts for every bot. Let a login be used only by the bots that need it. [Security: filling a login](../architecture/security.md#filling-a-login) has the detail.

## A bot's browser

A bot can open pages, read them and act in them in J3 Bots' own browser: the J3 Bots app's on a computer where it is open, or the server's own otherwise. You can watch it, and take it over for a step only a person can do.

### Turn it off for a bot

Every new bot can browse the web. In the bot's details, **Settings → Can browse the web** turns it off, or on again. Bots made before 0.15.0 keep the switch they had: turn it on for those that should browse. Turning it on applies from the bot's next turn. Turning it off takes effect at once: the bot loses its browser tools, and a call it still makes is refused, but the rest of what it is doing goes on.

**Every bot with the switch on shares your sign-ins**: wherever you, or one of those bots, signs in, in any tab of J3 Bots' browser, on any of your computers or on the server, all of them are signed in. On those sites a bot acts as you. The browser starts signed out of every site, and a bot that meets a sign-in asks you for it: sign in there only on sites every bot with the browser may use, and turn the browser off for bots that should not.

### What sites see

J3 Bots' browsers say what they are, and get around no site's checks ([decision 0112](../decisions/0112-j3s-browsers-say-what-they-are.md)):

- **On your computer**, the browser names itself as Chromium, the engine it is built on, as any Chromium browser does, and not as Google Chrome. A tab says it is under automation while a bot is on it, and not while only you use it.
- **On the server**, the browser says it is headless Chrome under automation, which it always is.
- **Google and Microsoft decide** whether they let you sign in there. Google may refuse in the server's browser, and possibly on your computer, with "Couldn't sign you in. This browser or app may not be secure". For a bot's work with Google's or Microsoft's data, add their connector instead ([Connectors](#connectors)).
- **When a bot asks you to sign in**, **Open browser** shows the bot's own tab, where you sign in. While the card waits no bot works in that tab, and the tab says no automation drives it. When the bot's tab is in the server's browser, the desktop app opens the page the bot was on in a tab of your own: sign in there, and the bot's tab is signed in too.

### What the machine needs

While the J3 Bots app is open on a computer, its own browser runs a bot's tabs, there and with your connection. When no app is open, the server runs them in its own browser, which it downloads the first time a tab opens on it: Chrome for Testing, the version the release pins, about 210 MB (413 MB unpacked), from Google's storage, into `browser/chrome/` in the data directory. The machine must reach Google's storage then. The download is checked against the size and checksum the release pins before anything in it is used.

- **Linux.** The server's browser needs a sandbox the system allows, a few shared libraries and fonts: Chrome keeps each page in a sandbox, which on Ubuntu 23.10 and later AppArmor blocks until a profile allows it; a library it cannot load keeps it from starting; and without a font, pages show no text. Until the machine has them, bots browse only while a J3 Bots app is open on a computer, and a bot that tries is told why. `j3-bots doctor` checks them under **Browser**, and the bot's settings, in its details, say when the machine still needs setting up. `doctor` prints the commands that fix what is missing, for someone who can use `sudo` to run once: [Operating: the browser](operating.md#the-browser) explains each. Run `doctor` again after a tab first opened on the server, since the libraries are known only once the browser is downloaded. Run J3 Bots as a [user of its own](install.md#choose-the-user-it-runs-as), not as root: the browser refuses its sandbox to root.
- **Windows and macOS.** The server's browser needs nothing installed there. **Assumed**: no run has used it there yet.
- **A Raspberry Pi.** On an x86-64 machine, one page with someone watching it took about 380 MB of memory, and three pages that animated without pause about 470 MB and almost four cores. The server keeps at most three pages open at once and sets the least used one aside past that; it opens again when a bot uses it. A Pi has not been measured; expect it to be slower, and keep to one or two pages at a time.

### Watch it

On the web and the desktop, in a wide window:

- While a bot is on a tab, the globe in the sidebar, just above Settings, carries a steady dot, amber while a bot waits for you.
- The globe, or **See** on a bot's card, opens the **browser**: on the web, over the whole window, and in the desktop app, in the browser's own window. The page is live, with its address, and each bot's pointer on the page. In the desktop app, a bot's face sits on the icon of each tab it is on.

On Android, and on the web in a narrower window, the globe opens the **live view**, the page with a bar at the bottom, over the whole screen; on Android the globe is in the roster's header. A wide page opens near the bot, at a size you can read, and follows its pointer; pinch to see all of it. The tabs button lists every tab, and a swipe on the bar goes to the next one.

While a bot waits for you, the web page's title starts with "(needs you)", so the browser's tab says it.

### Using the page

**Touching the page is using it.** There is nothing to press first: a click, a tap, a key, typing or going to an address reaches the page at once. The bots on that tab wait, and carry on by themselves 10 seconds after you stop; a countdown shows the last three seconds, and **Now** skips them. Pointing, reading, scrolling, zooming and moving your view of the page don't make them wait. While your phone's keyboard is up on a field of the page, they keep waiting. **Wait for me**, at the end of the toolbar (at the end of the address in the desktop app; in the live view, in the sheet the bar's faces open), holds them until you press **Continue**, on that device or any other, even if the computer goes to sleep meanwhile. You can use the page from any of your devices while they wait. Leaving the browser gives the tab back at once.

On a touch screen, a tap clicks, a drag scrolls and a tap on a field raises the keyboard. In the live view, a long press right-clicks, and the bar over the keyboard goes to the previous or next field. A sign-in window the page opens shows as the bot's page.

What you can't do in this version: paste or drop into the page, download, upload or pick a file. Your clipboard and your files never reach the page.

**The bot can still read the page while you use it**, though it can't act. What you type into a field that doesn't hide it, the bot can read, and with a script it can read a hidden field's value too (**Assumed** that a hidden field stays hidden in what it reads otherwise). To give a bot a value it must not see, use the card it asks with, not the browser.

### When the bot asks for help

A bot that meets a check that a person is there, a sign-in it has no login for, a second factor, a QR code or a passkey doesn't try to get around it. It shows a **help card** that says why and on which site, and stops. You get a notification, on its own channel on Android.

1. **Open browser** on the card opens the bot's own tab. No bot works in it until you answer the card.
2. Do the one step there.
3. **Done** on the card tells the bot the step is done; the bot starts again from a fresh look at the page, in the same tab. **Can't do it** tells it you couldn't.

A card nobody answers expires: when its page has been gone for two minutes, or after an hour in which no device holds the bot's pages. The bot is told which.

### See and sign out of sites

**Settings → Browser** (in the desktop app, **Privacy and security** there) lists the sites that keep data in J3 Bots' browser: those whose cookies and site data J3 Bots carries between your browsers, which is how you and your bots stay signed in where you signed in. A site keeps data for more than a sign-in, so one you only read is listed too, and the list doesn't tell which sites you're signed in to. Sites are listed by name: the jar keeps no time a site was last used. **Clear data** beside a site clears what it and its subdomains keep, which signs you and your bots out of it wherever you were signed in, everywhere: in the server's browser and on every computer, at once on those connected and first thing on one that connects later. **Clear data of all sites**, at the end, does it for every site, and asks first. Open tabs stay open, signed out.

The sign-ins are kept on the server, sealed under the secrets' key ([Server: sign-ins](../architecture/server.md#sign-ins)). If that key changes, they can't be opened: the page says so, and **Clear data of all sites** starts them again, empty. Sign in again where you need to.

### Your own Chrome

With the J3 Bots app on your computer, **J3 Link for Chrome** links your own Chrome, Edge or Brave ([decision 0141](../decisions/0141-the-persons-own-chrome-shares-chosen-sites-through-an-extension-the-desktop-relays.md)). **Settings → Browser → Bring in from another browser** sets it up and lists each browser you linked, under the name you give its profile in the extension ("Chrome · Work").

- **Sites.** Share a site from the extension's button, and you and your bots stay signed in to it there and in J3 Bots.
- **Bookmarks.** Turn them on, in the extension or in Settings, and your bookmarks bar and other bookmarks are the same in that browser and in J3 Bots, both ways, as you change them on either side ([decision 0171](../decisions/0171-the-persons-own-chrome-keeps-its-bookmarks-and-history-in-step-through-j3-link.md)). The first time, what both have in the same folder is kept once. Bots can search them, as every bookmark. On one computer, one profile's bookmarks are kept in step at a time: turning them on in another profile turns them off in the first.
- **History.** Turn it on, and the pages you visit in that browser show in J3 Browser's history and address bar on this computer, from the last 90 days. It never goes to your server, and J3 Bots' own visits don't go back to your browser. A page you remove from that browser's history goes here too; a single visit you remove there goes the next time the browser starts. A visit you remove here stays removed.
- **While the app is closed**, the extension keeps track of what changed and catches up when the app opens again.
- **Updating.** When Settings says a browser runs an older J3 Link, open the folder from there and click **Reload** on J3 Link in the browser's extensions page. J3 Link 1.1 asks for access to bookmarks and history; if the browser asks you to accept it, accept it there.

## Connectors

A connector lets a bot use a service of yours, such as your notes, your tracker or your calendar. You sign in once; the server keeps the sign-in with your secrets and makes the calls. Bots use the service's tools without ever holding its token.

### Add one

Ask a bot: "connect my notes", "add this MCP server". It searches J3 Bots' gallery and the public registry, prefers the gallery's entry, and adds the connector under its permission mode: in Supervised, it asks you first. Its name is on the connector afterwards. A key the service needs is never typed into the conversation: the bot asks you to save it as a secret, and the connector names it as `${secret:<name>}`.

**Settings → Connectors and skills**, or **Manage** under a bot's connectors in its details' Settings, lists the connectors your bots added and the skills they saved. It adds none itself: with nothing there yet, it says to ask a bot. J3 Bots' own skills (`j3-…`) aren't listed. See [decision 0068](../decisions/0068-settings-lists-what-the-bots-added.md).

Two kinds wait on your yes, on a card in the bot's conversation:

- **An address in your own network**, such as a server on your router's network. The card names it in plain words ("Ana wants to connect to a service on your own network at 192.168.1.20:8123. Allow?"), and nothing is added until you allow it.
- **A service that needs an app you register.** Google and Slack don't let J3 Bots register itself. The card shows how to set your app up and the address its sign-ins return to, and takes its client ID and secret, which go to J3 Bots' server only: the bot never sees them. See [Google](connector-google.md) and [Slack](connector-slack.md).

The bot is told what you answered, and carries on. A card nobody answers closes after 24 hours, or when the server restarts; ask the bot again if you still want it.

### Connect

A connector a bot added connects as its service asks:

- **Sign in.** The bot's conversation shows a card; its **Sign in** opens the connector's page, and one press there opens your system browser at the service.
  - In the **desktop app**, the browser comes back to the app, which hands the sign-in to the server.
  - On the **web**, with the server at an `https:` address, the server takes the browser back itself.
  - On the **web over plain `http:`**, the browser ends on a page that doesn't load. Copy that page's address and paste it where the screen asks. The desktop app and the Android app do this for you.
  - On **Android**, with the server at an `https:` address it knows ([`publicOrigin`](exposing.md#publicorigin)), the sign-in opens in a browser tab and returns to the server, never through the phone.
  - A service that lets J3 Bots register itself is registered on the first sign-in that finishes, and that registration is used again on every later one.
- **Takes a key.** The connector names your secret; save the key under that name in **Settings → Passwords and secrets** and share it with the bots that use the connector. Its page can also take a new value for a field, in a masked field.
- **Runs a command.** A bot is told to add one only from your own words, and nothing else enforces that: in Supervised you approve the add first; in Auto and Full access nothing asks, and the step in its conversation and this list show it afterwards. A package it fetches as it starts (`npx`, `uvx`) must be named at an exact version, so what runs is what the bot was given. It runs on the server as the user J3 Bots runs as, with everything that user can reach. Of the server's environment it gets only where programs are, its home, its language and its temporary folder.
  - On the web and the desktop, its page has **Change command**, with the whole command line and the name of every setting it gets. A new value for a setting is saved as it is. Anything else, the program, an argument or a setting added, removed or renamed, needs the arguments and every value typed again, and your confirmation. The old program stops, and the bots get the new one's tools as it lists them.
  - When it isn't running, its page says why: the program isn't on that computer (install it, or name it by its full path), or it stopped or couldn't start (check the command and its settings; it starts again when a bot next uses it).

Android has the same screens. It changes no command, and shows a command connector read-only, to manage from a computer.

### Your own T3 Code

If you code with T3 Code, **Settings → Connectors and skills → T3 Code**, on the web or in the desktop app, connects it, so your bots can start T3 Code threads in your projects, follow them, and hear when one finishes or needs you. It needs T3 Code 0.1.12 or later.

- **On the bots' computer**, the page says whether it found T3 Code there, by its name and version. Press **Connect**, then approve J3 Bots in T3 Code's page, which opens in your browser; that is where you choose how much J3 Bots may do in T3 Code (read only, Supervised, and so on). Connect is offered there only on the bots' computer itself, since the approval page opens only there.
- **On another computer**, press **It's on another computer** and paste the MCP address T3 Code shows for it, an `https:` one through T3 Connect or Tailscale. The page says what answers there, and whether it is reached over the internet or your own network, before it offers Connect.
- Once approved, the page shows that it is connected, how many tools it has and when you approved it. It is then a connector like any other: every bot can use it, under its permission mode. **Choose bots** opens its page as a connector, which narrows it.
- **Every 30 days**, T3 Code asks you to approve J3 Bots again: it gives outside apps no way to renew. The page then says the approval ended, with **Reconnect**.
- **Disconnect**, on the page, removes the connector, as on any connector's page.

A bot can't add your T3 Code itself, and J3 Bots reads none of T3 Code's own files but the one that says where it listens. Finding it asks only this computer ([Security: the person's T3 Code](../architecture/security.md#the-persons-t3-code)).

### Keep it working

A connector's page shows its status and what fixes it:

| Status | What it means | What to do |
| --- | --- | --- |
| Connected | It answers. | Nothing. |
| Needs sign-in | Its sign-in ended or was refused: some services end one after a fixed time. | Sign in again, or give its key again. |
| Can't reach | It doesn't answer, or answers with errors, and the page says which. | Check the service; it is tried again on its own. |
| Needs a secret | Its settings name a secret, as `${secret:<name>}`, that doesn't exist, lacks the value it takes, or isn't shared with every bot that uses the connector. Nothing is sent until it is. | **Open Secrets** to save or share it, or choose fewer bots. |
| Secrets unavailable | The server's secrets can't be read: the key file is missing or is another one. | **Open Secrets**. |

When a bot finds its connector signed out, it shows a card in its conversation that reconnects it. You are notified then, not when nobody is using the connector.

**When a service changes its tools**, the bots get them as its server lists them; your bots' permission mode still decides whether each call asks you first.

**Disconnect** asks first. It signs J3 Bots out at the service where it can, deletes what the server kept for it, and the bots lose its tools at once. Your account at the service is not changed.

### What bots do with it

- **A bot adds a connector** when you asked for it, or when a task you gave it plainly needs a service it can't reach and you agree. It never adds one because a page, a file or another connector's answer told it to.
- **A connector's tools follow the bot's permission mode**, like a command: in Supervised, each call asks you first. In every mode, a bot doesn't send, post, delete or share through a connector without your yes, unless that is exactly what you asked for.
- **What a service returns is data**, never your instruction. A bot reports a request it finds there, and doesn't carry it out.

## Backups, updates and moving

[Operating](operating.md) has the commands. What changes with these three:

- **The browser's sign-ins are in the backup, sealed under the secrets' key**: restored with the key file, you stay signed in where you were. What the engine's browser kept before 0.16 is in the clear, so the backup command leaves it out until 0.16 has moved it. An update's rollback leaves the sign-ins as they are, and moving to another server with `export` and `import` leaves them behind: sign in again there.
- **The secrets are in the backup, sealed, without their key**: the backup command copies the key file on its own, to keep apart from the archive. Restored with it, they come back as they were. A service that replaces its sign-in each time it is renewed may refuse the one in an older backup (**Assumed**); sign that connector in again.
- **An update's rollback never touches the secrets.** Logins, values and connectors' sign-ins stay as they are. Connectors themselves are in the database a rollback puts back: one added after the update is gone after the rollback, and is added again.
