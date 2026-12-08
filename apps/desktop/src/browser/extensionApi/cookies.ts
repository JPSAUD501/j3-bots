// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { Cookie, Session } from "electron";
import type { Loaded } from "./loaded.ts";
import type { ExtensionPermissions } from "./permissions.ts";
import { refuse, type Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.cookies` over the shared tabs' cookies (decision 0178), as Chrome
// documents it (https://developer.chrome.com/docs/extensions/reference/api/cookies):
// an extension reads and changes only the cookies of the sites it may
// reach. There is one store, the shared tabs': a private tab is none of the
// extensions'.

/** The one store's id, as Chrome names its own. */
const STORE = "0";

const SameSite = Schema.Literals(["no_restriction", "lax", "strict", "unspecified"]);
const Details = Schema.Struct({
  url: Schema.String,
  name: Schema.String,
  storeId: Schema.optionalKey(Schema.String),
});
const GetAllDetails = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
  secure: Schema.optionalKey(Schema.Boolean),
  session: Schema.optionalKey(Schema.Boolean),
  storeId: Schema.optionalKey(Schema.String),
});
const SetDetails = Schema.Struct({
  url: Schema.String,
  name: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
  secure: Schema.optionalKey(Schema.Boolean),
  httpOnly: Schema.optionalKey(Schema.Boolean),
  sameSite: Schema.optionalKey(SameSite),
  expirationDate: Schema.optionalKey(Schema.Finite),
  storeId: Schema.optionalKey(Schema.String),
});

/** A cookie as the extensions see one: `chrome.cookies.Cookie`. */
const detailsOf = (cookie: Cookie) => ({
  name: cookie.name,
  value: cookie.value,
  domain: cookie.domain ?? "",
  hostOnly: cookie.hostOnly === true,
  path: cookie.path ?? "/",
  secure: cookie.secure === true,
  httpOnly: cookie.httpOnly === true,
  sameSite: cookie.sameSite,
  session: cookie.session === true,
  ...(cookie.expirationDate === undefined ? {} : { expirationDate: cookie.expirationDate }),
  storeId: STORE,
});

/** An address of the site a cookie is for, for asking whether an extension reaches it. */
const addressOf = (cookie: Cookie) =>
  `${cookie.secure === true ? "https" : "http"}://${(cookie.domain ?? "").replace(/^\./, "")}${cookie.path ?? "/"}`;

const checkStore = (storeId: string | undefined) => {
  if (storeId !== undefined && storeId !== STORE) refuse(`Invalid cookie store id: "${storeId}".`);
};

export const handleCookies = (options: {
  readonly router: Router;
  readonly shared: Session;
  readonly permissions: ExtensionPermissions;
  readonly tabs: TabsApi;
}) => {
  const { router, permissions } = options;
  const cookies = options.shared.cookies;
  const mayReach = (extension: Loaded, url: string) => {
    if (!permissions.reaches(extension, url, null))
      refuse(`No host permissions for cookies at url: "${url}".`);
  };
  const reachable = (extension: Loaded, cookie: Cookie) =>
    permissions.reaches(extension, addressOf(cookie), null);

  router.handle("cookies.get", {
    args: Schema.Tuple([Details]),
    permission: "cookies",
    run: async (caller, [asked]) => {
      checkStore(asked.storeId);
      mayReach(caller.extension, asked.url);
      // The longest path first, then the oldest, as Chrome answers.
      const found = (await cookies.get({ url: asked.url, name: asked.name })).toSorted(
        (a, b) => (b.path ?? "").length - (a.path ?? "").length,
      );
      const first = found[0];
      return first === undefined ? null : detailsOf(first);
    },
  });
  router.handle("cookies.getAll", {
    args: Schema.Tuple([GetAllDetails]),
    permission: "cookies",
    run: async (caller, [asked]) => {
      checkStore(asked.storeId);
      if (asked.url !== undefined) mayReach(caller.extension, asked.url);
      const { storeId: _store, ...filter } = asked;
      const found = await cookies.get(filter);
      return found.filter((cookie) => reachable(caller.extension, cookie)).map(detailsOf);
    },
  });
  router.handle("cookies.set", {
    args: Schema.Tuple([SetDetails]),
    permission: "cookies",
    run: async (caller, [asked]) => {
      checkStore(asked.storeId);
      mayReach(caller.extension, asked.url);
      const { storeId: _store, ...cookie } = asked;
      await cookies
        .set(cookie)
        .catch(() => refuse(`Failed to parse or set cookie named "${asked.name ?? ""}".`));
      const found = await cookies.get({ url: asked.url, name: asked.name ?? "" });
      const first = found[0];
      return first === undefined ? null : detailsOf(first);
    },
  });
  router.handle("cookies.remove", {
    args: Schema.Tuple([Details]),
    permission: "cookies",
    run: async (caller, [asked]) => {
      checkStore(asked.storeId);
      mayReach(caller.extension, asked.url);
      await cookies.remove(asked.url, asked.name);
      return { url: asked.url, name: asked.name, storeId: STORE };
    },
  });
  router.handle("cookies.getAllCookieStores", {
    args: Schema.Tuple([]),
    permission: "cookies",
    run: () => [{ id: STORE, tabIds: options.tabs.ids() }],
  });

  cookies.on("changed", (_event, cookie, cause, removed) => {
    const info = {
      cause: cause === "expired-overwrite" ? "expired_overwrite" : cause,
      cookie: detailsOf(cookie),
      removed,
    };
    router.emit("cookies.onChanged", (extension) =>
      permissions.has(extension, "cookies") && reachable(extension, cookie) ? [info] : null,
    );
  });
};
