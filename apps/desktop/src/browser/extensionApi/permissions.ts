// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { Loaded } from "./loaded.ts";
import { anyCovers, anyMatches, matchPattern } from "./patterns.ts";
import { refuse, type Router } from "./router.ts";

// What an extension may do beyond its manifest's own (decision 0178):
// `chrome.permissions`, the sites it may reach, and the tab the person
// pressed its button on (`activeTab`), which it may reach until that tab
// goes to another site or closes, as Chrome has it
// (https://developer.chrome.com/docs/extensions/develop/concepts/activeTab).

const Permissions = Schema.Struct({
  permissions: Schema.optional(Schema.Array(Schema.String)),
  origins: Schema.optional(Schema.Array(Schema.String)),
});

/** A match pattern, as MV2's `permissions` held host access too. */
const isHostPattern = (entry: string) => entry === "<all_urls>" || entry.includes("://");

/** The APIs `extension`'s manifest asks for now, without the sites. */
const apisOf = (extension: Loaded) =>
  (extension.manifest.permissions ?? []).filter((each) => !isHostPattern(each));

/** The sites `extension`'s manifest asks for now. */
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

export const makePermissions = (options: { readonly router: Router }): ExtensionPermissions => {
  const { router } = options;
  /** The tabs each extension was invoked on, by its id. */
  const active = new Map<string, Set<number>>();

  const has = (extension: Loaded, permission: string) =>
    apisOf(extension).includes(permission) || extension.granted.permissions.has(permission);
  const reaches = (extension: Loaded, url: string, tab: number | null) =>
    anyMatches([...originsOf(extension), ...extension.granted.origins], url) ||
    (tab !== null && has(extension, "activeTab") && (active.get(extension.id)?.has(tab) ?? false));

  router.handle("permissions.getAll", {
    args: Schema.Tuple([]),
    run: (caller) => ({
      permissions: [
        ...new Set([...apisOf(caller.extension), ...caller.extension.granted.permissions]),
      ],
      origins: [...new Set([...originsOf(caller.extension), ...caller.extension.granted.origins])],
    }),
  });
  router.handle("permissions.contains", {
    args: Schema.Tuple([Permissions]),
    run: (caller, [asked]) =>
      (asked.permissions ?? []).every((each) => has(caller.extension, each)) &&
      (asked.origins ?? []).every((each) =>
        anyCovers([...originsOf(caller.extension), ...caller.extension.granted.origins], each),
      ),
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
      // What it asks for within its manifest is what the person agreed to as they added it.
      const permissions = (asked.permissions ?? []).filter((each) => !has(extension, each));
      const origins = (asked.origins ?? []).filter(
        (each) => !anyCovers([...originsOf(extension), ...extension.granted.origins], each),
      );
      for (const each of permissions) extension.granted.permissions.add(each);
      for (const each of origins) extension.granted.origins.add(each);
      if (permissions.length > 0 || origins.length > 0)
        router.emit("permissions.onAdded", () => [{ permissions, origins }], extension.id);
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
      const origins = (asked.origins ?? []).filter((each) =>
        extension.granted.origins.delete(each),
      );
      if (permissions.length > 0 || origins.length > 0)
        router.emit("permissions.onRemoved", () => [{ permissions, origins }], extension.id);
      return permissions.length > 0 || origins.length > 0;
    },
  });
  // Chrome's ask, in a menu of its own, for access the person has not given yet: there is no
  // such ask here, where an extension reaches every site its manifest names.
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
