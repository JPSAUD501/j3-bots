# 0181: An extension's sync storage is kept on the device, in its local store

**Status:** Accepted for 0.26. Builds on [0178](0178-j3-runs-its-own-extensions-runtime.md) and [0180](0180-an-extensions-site-access-is-the-persons-through-a-narrowed-copy.md).

## Context

Chrome gives every extension with `storage` four areas: `local`, `session`, `sync` and `managed`. With no one signed in, `sync` is a store of its own on the device, apart from `local`, with its own quotas, and `managed` is read-only and empty where no policy sets it. Many extensions keep their settings in `sync` and read them from every context: Return YouTube Dislike reads them in its service worker, its popup and its content script on YouTube.

Electron keeps `local` and `session`, and gives an extension `sync` and `managed` objects, with Chrome's constants, whose every call fails with `"sync" is not available in this instance of Chrome` (**Verified** on Electron 44.11.6, castlabs, Chromium 152, 2026-12-09, in a page, a service worker and a content script). Until now J3's runtime meant to stand `local` in for `sync`, but Electron's own `sync` object was there, so it never did: Return YouTube Dislike logged that error at each start and read its settings as `undefined`.

J3's runtime reaches an extension's pages and its worker through the shared partition's preload. Nothing of the app's reaches the world of an extension's content scripts: Chromium gives that world a number of its own as it first runs one, and loads its scripts from the extension's folder, as the manifest names them.

## Decision

**`sync` and `managed` are J3's, in every context of the extension, its content scripts included. `sync` is kept in the extension's own `local` store, under keys of J3's, which `local` no longer shows.**

- **One store every context reaches.** `sync`'s items are kept in the extension's `local` store, each under `j3-bots.storage.sync:` and its key. That store is the one Electron gives every context of the extension, content scripts included, keeps on disk, and removes with the extension, as Chrome's `sync` is removed when no one is signed in.
- **Two areas, as Chrome has them.** `local` shows the extension's own keys alone: in `get` of everything, `getKeys`, `getBytesInUse` of everything, `clear`, and its changes. A key the extension keeps in both areas is two items.
- **Changes in every context.** Electron tells every context of an extension of each change to its `local` store. A change to J3's keys reaches the extension as `sync`'s: `storage.onChanged` with the area `"sync"`, and `storage.sync.onChanged`.
- **Chrome's API and quotas.** `get`, `getKeys`, `getBytesInUse`, `set`, `remove` and `clear`, each with a promise or a callback, `runtime.lastError` on a failure, and Chrome's own `TypeError` for arguments that fit none of its forms. `set` holds to `QUOTA_BYTES_PER_ITEM`, `QUOTA_BYTES` and `MAX_ITEMS`, an item counted as its key and its value as JSON in UTF-8, and fails with Chrome's messages (**Read** in Chromium 152.0.7977.169, `settings_storage_quota_enforcer.cc`). `set`, `remove` and `clear` hold to `MAX_WRITE_OPERATIONS_PER_MINUTE` and `MAX_WRITE_OPERATIONS_PER_HOUR`, each in buckets refilled whole as their time runs out (**Read**, `quota_service.cc` and `storage_api.cc`).
- **`managed` is empty.** No policy sets an extension's managed storage here: `get` answers the defaults it is given or nothing, and `set`, `remove` and `clear` fail with Chrome's `This is a read-only store.`
- **Content scripts get it from the copy.** The script that installs the areas (`extensionApi/storage.ts`) runs first in the main world of each of the extension's pages and its worker, from the preload, and first in the world of its content scripts, from the copy it loads from: for an extension with `storage`, the copy of [0180](0180-an-extensions-site-access-is-the-persons-through-a-narrowed-copy.md) carries the script as `j3-bots-storage-areas.js` and names it before the extension's own in each content script of its world (`withPrelude` in `siteAccess.ts`). Such an extension loads from a copy even where the person narrows none of its sites.

## Costs

- **Writes are counted per context.** Chrome counts an extension's writes to `sync` against its per-minute and per-hour limits together; J3 counts each context's, so an extension writing from several contexts at once is refused later than in Chrome.
- **`sync.setAccessLevel` fails.** `sync` shares `local`'s store, and so the access `local.setAccessLevel` gives content scripts. `sync.setAccessLevel` fails with Chrome's message for an area that cannot set one.
- **Scripts an extension adds as it runs.** One it registers or injects (`chrome.scripting`) runs in the same world as its declared scripts, which has the areas once a declared script has run in that page. A page where only such a script runs sees Electron's `sync`, which fails, and J3's keys in `local`.
- **An unpacked extension with no `key`** loads from its own folder (0180), so its content scripts see Electron's `sync`, and J3's keys in `local`. Its pages and its worker have J3's areas.
- **A copy on disk** of each extension with `storage` and content scripts, the size of the extension.
- **The keys are kept.** Data the person's extensions keep is under `j3-bots.storage.sync:`; a change of that prefix would need to move it.

## Rejected

- **A store in the main process, through the runtime's calls.** It would follow the other APIs of 0178, but no channel of the app's reaches a content script's world, so a content script, where many extensions read their settings, would still fail.
- **Standing `local` in for `sync`.** One area for both mixes keys an extension keeps apart, and tells every change as `local`'s.
