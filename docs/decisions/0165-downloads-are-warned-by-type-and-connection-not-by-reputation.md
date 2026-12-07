# 0165: Downloads are warned by type and connection, not by reputation

**Status:** Accepted for 0.26.

## Context

The desktop app's browser saved every download without a word. Chrome holds a download it has reason to doubt and asks the person whether to keep it. It doubts a file for three reasons: its type runs as a program, it came over an insecure connection from a secure page, or Google Safe Browsing knows it or its site as harmful. J3 Bots' browser runs on the person's own computer, with the person's files, so a file kept there by mistake costs as much as it does in Chrome.

## Decision

**A person's download is held, paused, with Keep and Discard, when its type runs as a program on this system or when a secure page downloads it over plain `http:`. Nothing checks a download's reputation.**

- **By type.** The file's extension is checked against the types that run as a program on the system the app runs on (`runnableFile` in `apps/desktop/src/browser/files.ts`): installers, executables, scripts and launchers on Windows, applications, packages, disk images and scripts on macOS, scripts, packages and AppImages on Linux, and Java archives everywhere. The lists are J3 Bots' own, written from what each system runs. A download whose place the person picked in a save dialog is not warned by type, as in Chrome, where a download that asked is one the person meant.
- **By connection.** A download over `http:` begun from an `https:` page is warned, but on loopback names, where nothing crosses a network.
- **Held, not blocked.** A held download is paused from its first moment and stays in the bubble and the downloads page with the reason and Keep or Discard. Discard deletes what came in. A bot's file handed to the person, one too large for the server, is warned by type before it opens. A bot's download kept for the server is not warned: it never runs on this computer.
- **No reputation check.** No download, address or file hash is sent anywhere to be checked.

## Why no reputation check

- **Google Safe Browsing's Update API (v4) and its successor (v5) are for non-commercial use only**, need an API key from a Google Cloud project, and Google steers commercial products to the paid Web Risk API. J3 Bots is AGPL software anyone may run commercially, and an API key cannot be shipped in an open-source client.
- **They know addresses, not files.** The lists match URL hash prefixes. Chrome's file verdicts come from its download protection service (`CheckClientDownload`), which is not a public API.
- **A self-made list would be a weaker copy.** Matching only the download's address against the URL lists would catch little of what Chrome's warning catches, and would present J3 Bots' browser as checked when it is not.
- **It would send what the person downloads somewhere else.** Even hash prefixes tell a third party something of what the person downloads.

## Costs

- **A known harmful file of a safe-looking type**, as a document with a macro, is saved without a warning, as it would be in Chrome with Safe Browsing off.
- **The type lists need upkeep** as systems add types that run.

## Rejected

- **Blocking held types outright.** The person downloads installers on purpose; Chrome asks, and so does J3 Bots.
- **Safe Browsing with the person's own API key**, as a setting. Few would set one up, and those who did would still get only the address lists, which are not the warnings Chrome shows.
