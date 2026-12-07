# 0164: What is typed goes to the engine only as Chrome sends it

**Status:** Accepted for 0.26.

## Context

Chrome's address bar lists the searches the default engine suggests as the person types. To do that it sends what is typed to the engine, keystroke after keystroke. The owner asked for the same suggestions, with a setting as Chrome's ("Autocomplete searches and URLs") and a decision on private tabs. Until now nothing typed in the desktop's address bar left the computer before Enter.

## Decision

**What is typed in the address bar goes to the search engine for its suggestions as Chrome sends it: on until the person turns it off, never from a private tab, never what may be private to an engine the person did not choose for it, and without cookies.**

- **On by default**, as Chrome's is, and turned off in Settings → Browser ("Autocomplete searches and URLs"), kept as `browserSearchSuggest` in the desktop app's settings file, beside the engines ([0160](0160-the-address-bars-search-engines-are-the-computers.md)). Off, nothing typed leaves the computer before Enter.
- **Never from a private tab.** Chrome sends no suggestion request off the record (**Read** in Chromium's `base_search_provider.cc` at `01f45cc8`, `BaseSearchProvider::CanSendSuggestRequest`). A private tab here forgets everything as it closes, and the person expects what they type there to stay with it until they search.
- **Never what may be private to the default engine**, as Chromium's `SearchProvider::IsQueryPotentiallyPrivate` decides: an address of another scheme than `http:` or `https:`, one with a user name, a port, a query or a fragment, or an `https:` address with a path. Words, and plain addresses, go. An engine the person chose by its shortcut is asked whatever they type there, as Chromium asks it (`SearchProvider::Start`): they typed it for that engine.
- **Without cookies.** The main process asks, over Electron's network stack, which keeps the system's proxy and certificates, with no cookies at all, where Chrome sends the engine's. The suggestions are less personal than Chrome's, and the engine cannot tie what is typed to the person's account.
- **After a pause.** The window asks once the typing pauses for 100 ms, as Chromium waits, and the main process calls off the ask before it; what the computer knows shows at once, without waiting.
- **Only the engines that come with the browser** are asked, each at the address Chrome asks it. An engine the person adds has no suggestions: Chrome asks for its suggest address separately, which the form does not.

## Costs

- **What is typed reaches the engine before Enter**, as in Chrome: a person who types something and deletes it has still sent it. The setting, and a private tab, are the ways not to.
- **No personal suggestions.** Without cookies, an engine never suggests the person's own past searches.

## Rejected

- **Off by default.** Safer, but not what Chrome does, and the owner asked for Chrome's address bar; the setting is one switch away, and says what it sends.
- **Asking from private tabs too**, as the owner first assumed Chrome did. Chromium's source says it does not.
- **Asking from the window's page.** The page would need the engines' addresses in its content policy, and every window would ask on its own. The main process asks for all of them, under one rule.
