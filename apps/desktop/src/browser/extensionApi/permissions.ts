// SPDX-License-Identifier: AGPL-3.0-or-later
import { anyCovers, anyMatches, matchPattern } from "@j3-bots/browser/extensions";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import type { Loaded } from "./loaded.ts";
import { refuse, type Router } from "./router.ts";

// What an extension may do beyond its manifest's own (decision 0178):
// `chrome.permissions`, the sites it may reach, and the tab the person
// pressed its button on (`activeTab`), which it may reach until that tab
// goes to another site or closes, as Chrome has it
// (https://developer.chrome.com/docs/extensions/develop/concepts/activeTab).
//
// The sites an extension reaches are those its manifest, as loaded, asks
// for: the person's site access is a copy of it narrowed to their choice
// (decision 0180), and Chromium grants a site only as it loads one. So
// `permissions.request` grants no site the extension does not reach
// already: it answers as Chrome does when the person says no, and the
// extension's errors say why. The sites the person allows no extension on
// are none of J3's APIs' to reach either.

const Permissions = Schema.Struct({
  permissions: Schema.optional(Schema.Array(Schema.String)),
  origins: Schema.optional(Schema.Array(Schema.String)),
});

/** A match pattern, as MV2's `permissions` held host access too. */
const isHostPattern = (entry: string) => entry === "<all_urls>" || entry.includes("://");

/** The APIs `extension`'s manifest asks for now, without the sites. */
const apisOf = (extension: Loaded) =>
  (extension.manifest.permissions ?? []).filter((each) => !isHostPattern(each));

/** The sites `extension`'s manifest, as loaded, asks for now. */
const originsOf = (extension: Loaded) => [
  ...(extension.manifest.host_permissions ?? []),
  ...(extension.manifest.permissions ?? []).filter(isHostPattern),
];

/** What `extension` may ask for: what its manifest asks for, now or later. */
const declared = (extension: Loaded) => {
  const all = [
    ...(extension.manifest.permissions ?? []),
    ...(extension.manifest.optional_permissions ?? []),
  ];
  return {
    permissions: new Set(all.filter((each) => !isHostPattern(each))),
    origins: [
      ...all.filter(isHostPattern),
      ...(extension.manifest.host_permissions ?? []),
      ...(extension.manifest.optional_host_permissions ?? []),
    ],
  };
};

/** Why a site is not granted while the extension runs, as its errors say. */
const SITES_NOT_GRANTED =
  "permissions.request: J3 Bots doesn't grant site access while an extension runs. The person sets it in the extension's details, under Site access.";

export interface ExtensionPermissions {
  /** Whether `extension` has the API permission `permission`, from its manifest or granted later. */
  readonly has: (extension: Loaded, permission: string) => boolean;
  /** Whether `extension` may reach `url`'s page: its sites, or the tab `tab`'s `activeTab` grant. */
  readonly reaches: (extension: Loaded, url: string, tab: number | null) => boolean;
  /** Whether `extension` may know the address and title of the tab `tab`, at `url`. */
  readonly sees: (extension: Loaded, tab: number, url: string) => boolean;
  /** The person invoked `extension` on the tab `tab`: its button, its menu row, its shortcut. */
  readonly invoked: (extension: Loaded, tab: number) => void;
  /** The tab `tab` went to another site, or closed: no `activeTab` grant holds on it. */
  readonly tabLeft: (tab: number) => void;
  readonly forget: (extension: Loaded) => void;
}

export const makePermissions = (options: {
  readonly router: Router;
  /** The sites the person allows no extension on, as match patterns. */
  readonly blocked: () => ReadonlyArray<string>;
  /** `extension`'s worker or one of its pages was refused what it asked for, as its errors are to say. */
  readonly refused: (
    extension: BrowserExtensionId,
    from: "worker" | "page",
    message: string,
  ) => void;
}): ExtensionPermissions => {
  const { router } = options;
  /** The tabs each extension was invoked on, by its id. */
  const active = new Map<string, Set<number>>();

  const has = (extension: Loaded, permission: string) =>
    apisOf(extension).includes(permission) || extension.granted.permissions.has(permission);
  const reaches = (extension: Loaded, url: string, tab: number | null) =>
    !anyMatches(options.blocked(), url) &&
    (anyMatches(originsOf(extension), url) ||
      (tab !== null &&
        has(extension, "activeTab") &&
        (active.get(extension.id)?.has(tab) ?? false)));

  router.handle("permissions.getAll", {
    args: Schema.Tuple([]),
    run: (caller) => ({
      permissions: [
        ...new Set([...apisOf(caller.extension), ...caller.extension.granted.permissions]),
      ],
      origins: [...new Set(originsOf(caller.extension))],
    }),
  });
  router.handle("permissions.contains", {
    args: Schema.Tuple([Permissions]),
    run: (caller, [asked]) =>
      (asked.permissions ?? []).every((each) => has(caller.extension, each)) &&
      (asked.origins ?? []).every((each) => anyCovers(originsOf(caller.extension), each)),
  });
  router.handle("permissions.request", {
    args: Schema.Tuple([Permissions]),
    run: (caller, [asked]) => {
      const { extension } = caller;
      const may = declared(extension);
      for (const each of asked.permissions ?? [])
        if (!may.permissions.has(each))
          refuse(`Only permissions specified in the manifest may be requested.`);
      for (const each of asked.origins ?? []) {
        if (matchPattern(each) === null)
          refuse(`Invalid value for origin pattern ${each}: Invalid scheme.`);
        if (!anyCovers(may.origins, each))
          refuse(`Only permissions specified in the manifest may be requested.`);
      }
      // A site it does not reach already is not granted, and with it nothing it asked for, as
      // Chrome grants all of a request or none.
      if ((asked.origins ?? []).some((each) => !anyCovers(originsOf(extension), each))) {
        options.refused(
          extension.id,
          caller._tag === "worker" ? "worker" : "page",
          SITES_NOT_GRANTED,
        );
        return false;
      }
      // What it asks for within its manifest is what the person agreed to as they added it.
      const permissions = (asked.permissions ?? []).filter((each) => !has(extension, each));
      for (const each of permissions) extension.granted.permissions.add(each);
      if (permissions.length > 0)
        router.emit("permissions.onAdded", () => [{ permissions, origins: [] }], extension.id);
      return true;
    },
  });
  router.handle("permissions.remove", {
    args: Schema.Tuple([Permissions]),
    run: (caller, [asked]) => {
      const { extension } = caller;
      const required = new Set([...apisOf(extension), ...originsOf(extension)]);
      for (const each of [...(asked.permissions ?? []), ...(asked.origins ?? [])])
        if (required.has(each)) refuse("You cannot remove required permissions.");
      const permissions = (asked.permissions ?? []).filter((each) =>
        extension.granted.permissions.delete(each),
      );
      if (permissions.length > 0)
        router.emit("permissions.onRemoved", () => [{ permissions, origins: [] }], extension.id);
      return permissions.length > 0;
    },
  });
  // Chrome's ask, in a menu of its own, for access the person has not given yet: there is no
  // such ask here, where an extension reaches the sites its site access gives it.
  for (const name of ["permissions.addHostAccessRequest", "permissions.removeHostAccessRequest"])
    router.handle(name, {
      args: Schema.Tuple([Schema.Unknown]),
      run: () => undefined,
    });

  return {
    has,
    reaches,
    sees: (extension, tab, url) => has(extension, "tabs") || reaches(extension, url, tab),
    invoked: (extension, tab) => {
      const tabs = active.get(extension.id) ?? new Set<number>();
      tabs.add(tab);
      active.set(extension.id, tabs);
    },
    tabLeft: (tab) => {
      for (const tabs of active.values()) tabs.delete(tab);
    },
    forget: (extension) => active.delete(extension.id),
  };
};
