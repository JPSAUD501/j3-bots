# Your own Chrome

Keep using your own Chrome, Edge or Brave, and share with your bots only the sites you choose. An
extension called **J3 Link** keeps you signed in to them in both places. It can keep your bookmarks
and history in step too.

You need the J3 Bots desktop app on the same computer.

## Link your browser

1. In the desktop app, open **Settings → Browser → Bring in from another browser**. Under **Chrome,
   Edge and Brave**, press **Set up J3 Link**.
2. In your browser, open the extensions page it names and turn on **Developer mode**.
3. Press **Load unpacked** and choose the J3 Link folder that J3 Bots opened.
4. Back in J3 Bots, press **Link**.

Each browser profile links on its own. Give it a name in J3 Link, such as Work, to tell them apart
in Settings.

## Share a site

Open the site in your browser, press J3 Link's button, and press **Share**. The page must be
`https`.

**Your bots then use that site signed in as you**, every bot that may browse the web. Share only
what you want all of them to reach. **Stop sharing** is in the same place.

In Chrome on Windows, Google may tie its sign-in to that computer's Chrome, so a shared Google
account may not stay signed in here. Use a [connector](./connectors.md) for a bot's work with
Google.

## Bookmarks and history

Both are off until you turn them on, in J3 Link or in Settings.

- **Bookmarks** go both ways, and your bots can search them. One profile on a computer keeps them in
  step: turning them on in another turns them off in the first. A profile with more than 20,000 is
  not synced.
- **History** brings the last 90 days of your browser into J3 Bots' browser on that computer. It
  never goes to your server.

While J3 Bots is closed nothing is lost: J3 Link catches up when you open it again.

## Update or remove it

Your browser does not update J3 Link by itself. When Settings says a newer one came with J3 Bots,
open the folder from there, then press **Reload** on J3 Link in the extensions page.

**Unlink**, in J3 Link or in Settings, stops all of it. J3 Bots stays signed in to the shared sites
unless you choose to sign out of them.
