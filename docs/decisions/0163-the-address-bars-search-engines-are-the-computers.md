# 0163: The address bar's search engines are the computer's

**Status:** Accepted for 0.26.

## Context

The desktop's browser searched with Google, hardcoded. Chrome lets the person choose the default search engine, add their own with a `%s` address, and search any of them from the address bar by typing its shortcut and pressing Tab ("site search"). The owner asked for the same, and for a decision on where the choice is kept: on the computer, or on the server, which keeps some of the person's browser data (bookmarks, [0113](0113-the-persons-bookmarks-are-the-servers-and-a-bot-adds-only-to-its-own-folder.md); the look, [0149](0149-the-persons-look-is-one-kept-by-the-server.md)).

## Decision

**The default engine and the engines the person adds are kept by the desktop app, in its settings file, beside the browser's other settings of that computer. Seven engines come with the browser; the person picks one as the default and adds their own.**

- **Where it lives.** `browserSearchEngine` (the default's id, `google` until the person picks another) and `browserSearchEngines` (the person's own: id, name, shortcut, `%s` address) are entries of `desktop.json`, each read on its own as the file's other entries are (`apps/desktop/src/settings.ts`). The main process gives the pages every engine and the default in the browser's state (`addressBar` in `DesktopBrowserState`), and takes changes as commands (`setSearchEngine`, `saveSearchEngine`, `removeSearchEngine`), from Settings → Browser in the main window and from the search engines page in a browser window alike.
- **Why the computer's.** The address bar is the person's on one computer; bots never type in it. Everything it reads is already that computer's: the history, the open tabs, the spelling languages, the site settings, the zoom of each site. Keeping the engines there means no protocol change, no older server that cannot hold them, and an address bar that works the same before the app reaches its server. Bookmarks and the look are the server's because they are the same everywhere the person signs in, including the web and the phone, which have no address bar.
- **The engines that come with it** are Google, Bing, DuckDuckGo, Brave, Ecosia, Yahoo and Startpage, each with the shortcut Chrome gives it, its site (`google.com`, `bing.com`, …), in `apps/desktop/src/browser/searchEngines.ts`. Their names, shortcuts and addresses cannot be changed, and they cannot be removed, so a computer always has an engine to fall back to: a default the settings name but no longer have is Google.
- **The person's own** need a name, a shortcut with no space that no other engine uses, and an `http:` or `https:` address with `%s` (`searchEngineProblem` in `packages/desktop-bridge`). They can be changed, made the default and removed, all but the default.
- **Site search** is Chrome's: typing an engine's shortcut and pressing Tab, or a space right after it, searches with that engine; the field names it at its start, and Backspace there gives the shortcut back as text. An engine's shortcut followed by words is that search first, as Chrome ranks it. The shortcut is matched in any case, without a scheme or `www.`.

## Costs

- **A second computer starts from Google.** The person picks again there, and adds their engines again. Chrome syncs them with the person's account; here nothing does.
- **No engine is added by visiting its site.** Chrome adds an inactive engine for a site that describes its search (OpenSearch) and lets the person turn it on. That needs fetching each such description as the person browses, and a list of inactive engines to manage; it is left out until it is asked for.

## Rejected

- **The server's settings.** Every client would carry a setting only one of them uses, an older server could not keep it, and the address bar would need the server to search at all.
- **Editable built-in engines.** Chrome lets the shortcut of one be changed. Here a person who wants another shortcut adds the engine as their own, which keeps the built-in list fixed and the fallback certain.
