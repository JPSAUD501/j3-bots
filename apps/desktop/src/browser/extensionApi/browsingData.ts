// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { HistoryStore } from "../historyStore.ts";
import { refuse, type Router } from "./router.ts";

// `chrome.browsingData` as the browser's own Clear browsing data clears:
// the history of a span of time, the downloads list's, and the cache
// (`commands.ts`). The shared tabs' cookies and what sites keep are the
// shared sign-ins the server keeps for every browser and the bots browse
// with ([Sign-ins] in browser.md), and the passwords and form data are the
// person's secrets on the server: none of them is removed here, as none is
// from Clear browsing data, and `settings` says so in Chrome's own terms
// (`dataRemovalPermitted`). A call that asks for them removes what it may
// and leaves them. Checks and messages are Chromium's (**Read** at
// 152cb858, `chrome/browser/extensions/api/browsing_data/browsing_data_api.h`).

const NON_FILTERABLE = "At least one data type doesn't support filtering by origin.";
const INCOMPATIBLE_FILTER = "Don't set both 'origins' and 'excludeOrigins' at the same time.";

/** Chrome's data types (`browsingData.DataTypeSet`). */
const TYPES = [
  "appcache",
  "cache",
  "cacheStorage",
  "cookies",
  "downloads",
  "fileSystems",
  "formData",
  "history",
  "indexedDB",
  "localStorage",
  "passwords",
  "pluginData",
  "serviceWorkers",
  "webSQL",
] as const;
type DataType = (typeof TYPES)[number];

/** What an extension may remove here: what Clear browsing data removes. */
const PERMITTED: ReadonlySet<DataType> = new Set(["cache", "downloads", "history"]);
/** What Chrome lets an extension remove for some origins alone. */
const FILTERABLE: ReadonlySet<DataType> = new Set([
  "cache",
  "cacheStorage",
  "cookies",
  "fileSystems",
  "indexedDB",
  "localStorage",
  "serviceWorkers",
  "webSQL",
]);

const opt = Schema.optional;
const RemovalOptions = Schema.Struct({
  since: opt(Schema.Finite),
  origins: opt(Schema.NonEmptyArray(Schema.String)),
  excludeOrigins: opt(Schema.Array(Schema.String)),
  originTypes: opt(
    Schema.Struct({
      unprotectedWeb: opt(Schema.Boolean),
      protectedWeb: opt(Schema.Boolean),
      extension: opt(Schema.Boolean),
    }),
  ),
});
type RemovalOptions = typeof RemovalOptions.Type;
const DataTypeSet = Schema.Struct({
  appcache: opt(Schema.Boolean),
  cache: opt(Schema.Boolean),
  cacheStorage: opt(Schema.Boolean),
  cookies: opt(Schema.Boolean),
  downloads: opt(Schema.Boolean),
  fileSystems: opt(Schema.Boolean),
  formData: opt(Schema.Boolean),
  history: opt(Schema.Boolean),
  indexedDB: opt(Schema.Boolean),
  localStorage: opt(Schema.Boolean),
  passwords: opt(Schema.Boolean),
  pluginData: opt(Schema.Boolean),
  serviceWorkers: opt(Schema.Boolean),
  webSQL: opt(Schema.Boolean),
}) satisfies Schema.Schema<{ readonly [K in DataType]?: boolean | undefined }>;

/** The origins `given` names, each as `scheme://host[:port]`; refused as Chrome refuses one that is not. */
const originsOf = (given: ReadonlyArray<string> | undefined) =>
  given?.map((text) => {
    const url = URL.parse(text);
    if (url === null || url.origin === "null") refuse(`'${text}' is not a valid origin.`);
    return url.origin;
  });

export const makeBrowsingDataApi = (options: {
  readonly router: Router;
  readonly history: HistoryStore;
  /** Forgets the downloads that ended and began since `since`; the files stay. */
  readonly forgetDownloads: (since: number) => void;
  /** Empties the shared tabs' cache, of `origins` alone, or but `excludeOrigins`. */
  readonly clearCache: (filter: {
    readonly origins?: ReadonlyArray<string>;
    readonly excludeOrigins?: ReadonlyArray<string>;
  }) => Promise<void>;
  /** The browser changed: its pages read it again. */
  readonly changed: () => void;
}) => {
  const { router } = options;
  const permission = "browsingData";

  const remove = async (removal: RemovalOptions, asked: ReadonlyArray<DataType>) => {
    if (removal.origins !== undefined && removal.excludeOrigins !== undefined)
      refuse(INCOMPATIBLE_FILTER);
    const filtered = removal.origins !== undefined || removal.excludeOrigins !== undefined;
    if (filtered && asked.some((type) => !FILTERABLE.has(type))) refuse(NON_FILTERABLE);
    const origins = originsOf(removal.origins);
    const excludeOrigins = originsOf(removal.excludeOrigins);
    // Only the web's data is the person's to clear here; an extension's own stays.
    if (removal.originTypes?.unprotectedWeb === false) return;
    const removing = new Set(asked.filter((type) => PERMITTED.has(type)));
    const since = removal.since ?? 0;
    if (removing.has("history")) options.history.forget((visit) => visit.at >= since);
    if (removing.has("downloads")) options.forgetDownloads(since);
    if (removing.has("history") || removing.has("downloads")) options.changed();
    if (removing.has("cache"))
      await options.clearCache({
        ...(origins === undefined ? {} : { origins }),
        ...(excludeOrigins === undefined ? {} : { excludeOrigins }),
      });
  };
  const flags = () => Object.fromEntries(TYPES.map((type) => [type, PERMITTED.has(type)]));

  router.handle("browsingData.settings", {
    permission,
    args: Schema.Tuple([]),
    run: () => ({
      options: {
        since: 0,
        originTypes: { unprotectedWeb: true, protectedWeb: false, extension: false },
      },
      dataToRemove: flags(),
      dataRemovalPermitted: flags(),
    }),
  });
  router.handle("browsingData.remove", {
    permission,
    args: Schema.Tuple([RemovalOptions, DataTypeSet]),
    run: (_caller, [removal, types]) =>
      remove(
        removal,
        TYPES.filter((type) => types[type] === true),
      ),
  });
  // `removeCache`, `removeHistory`, `removeIndexedDB` and the rest, one type each.
  for (const type of TYPES)
    router.handle(`browsingData.remove${type.charAt(0).toUpperCase()}${type.slice(1)}`, {
      permission,
      args: Schema.Tuple([RemovalOptions]),
      run: (_caller, [removal]) => remove(removal, [type]),
    });
};
