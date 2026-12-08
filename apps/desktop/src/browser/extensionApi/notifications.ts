// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a notification's icon the extension names by path is read from its folder, in Electron's own call.
import * as NodePath from "node:path";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { type NativeImage, nativeImage, Notification } from "electron";
import type { Loaded } from "./loaded.ts";
import { refuse, type Router } from "./router.ts";

// `chrome.notifications` (decision 0178), shown as the system's own
// notifications, which Electron gives: the title and message, a list's
// items as lines, and the icon. A notification's buttons, image and
// progress are Chrome's own drawing, which the system's has no place for:
// they are taken and not shown.

const Options = Schema.Struct({
  type: Schema.optional(Schema.Literals(["basic", "image", "list", "progress"])),
  iconUrl: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  contextMessage: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.Int),
  items: Schema.optional(
    Schema.Array(Schema.Struct({ title: Schema.String, message: Schema.String })),
  ),
  requireInteraction: Schema.optional(Schema.Boolean),
  silent: Schema.optional(Schema.Boolean),
  buttons: Schema.optional(Schema.Array(Schema.Unknown)),
  imageUrl: Schema.optional(Schema.String),
  progress: Schema.optional(Schema.Int),
  eventTime: Schema.optional(Schema.Finite),
  isClickable: Schema.optional(Schema.Boolean),
});
type Options = typeof Options.Type;

/** The icon the extension names: a picture's data URL, or a file of its own. */
const iconOf = (extension: Loaded, url: string): NativeImage | null => {
  if (url.startsWith("data:")) {
    const image = nativeImage.createFromDataURL(url);
    return image.isEmpty() ? null : image;
  }
  const address = URL.parse(url, extension.url);
  if (address === null || address.origin !== new URL(extension.url).origin) return null;
  const folder = NodePath.resolve(extension.folder);
  const file = NodePath.resolve(folder, decodeURIComponent(address.pathname).replace(/^\/+/, ""));
  if (!file.startsWith(`${folder}${NodePath.sep}`)) return null;
  const image = nativeImage.createFromPath(file);
  return image.isEmpty() ? null : image;
};

const bodyOf = (options: Options) =>
  [
    options.type === "list"
      ? (options.items ?? []).map((item) => `${item.title} ${item.message}`).join("\n")
      : (options.message ?? ""),
    options.contextMessage ?? "",
  ]
    .filter((part) => part !== "")
    .join("\n");

interface Shown {
  readonly notification: Notification;
  options: Options;
  /** Closed by the extension, or as it was replaced: not by the person. */
  closedHere: boolean;
}

export interface NotificationsApi {
  readonly forget: (extension: BrowserExtensionId) => void;
}

export const makeNotificationsApi = (options: { readonly router: Router }): NotificationsApi => {
  const { router } = options;
  /** Each extension's notifications, by their ids. */
  const shown = new Map<BrowserExtensionId, Map<string, Shown>>();
  let made = 0;

  const of = (extension: BrowserExtensionId) => {
    const each = shown.get(extension) ?? new Map<string, Shown>();
    shown.set(extension, each);
    return each;
  };
  const close = (extension: BrowserExtensionId, id: string) => {
    const entry = shown.get(extension)?.get(id);
    if (entry === undefined) return false;
    entry.closedHere = true;
    entry.notification.close();
    shown.get(extension)?.delete(id);
    return true;
  };

  const show = (extension: Loaded, id: string, asked: Options) => {
    if (!Notification.isSupported()) refuse("Notifications are not supported here.");
    const icon = asked.iconUrl === undefined ? null : iconOf(extension, asked.iconUrl);
    if (asked.iconUrl !== undefined && icon === null)
      refuse("Unable to download all specified images.");
    close(extension.id, id);
    const notification = new Notification({
      title: asked.title ?? "",
      body: bodyOf(asked),
      silent: asked.silent === true,
      ...(icon === null ? {} : { icon }),
      urgency:
        (asked.priority ?? 0) >= 2 ? "critical" : (asked.priority ?? 0) < 0 ? "low" : "normal",
      timeoutType: asked.requireInteraction === true ? "never" : "default",
    });
    const entry: Shown = { notification, options: asked, closedHere: false };
    of(extension.id).set(id, entry);
    notification.on("click", () =>
      router.emit("notifications.onClicked", () => [id], extension.id),
    );
    notification.once("close", () => {
      if (of(extension.id).get(id) === entry) of(extension.id).delete(id);
      if (!entry.closedHere) router.emit("notifications.onClosed", () => [id, true], extension.id);
    });
    notification.show();
  };

  const Create = Schema.Union([Schema.Tuple([Schema.String, Options]), Schema.Tuple([Options])]);
  router.handle("notifications.create", {
    args: Create,
    permission: "notifications",
    run: (caller, args) => {
      const [first, second] = args;
      made += 1;
      const id =
        typeof first === "string" && first !== "" ? first : `${caller.extension.id}-${made}`;
      const asked = typeof first === "string" ? second : first;
      if (asked === undefined) return refuse("Error in invocation of notifications.create.");
      if (
        asked.type === undefined ||
        asked.iconUrl === undefined ||
        asked.title === undefined ||
        asked.message === undefined
      )
        refuse("Some of the required properties are missing: type, iconUrl, title and message.");
      show(caller.extension, id, asked);
      return id;
    },
  });
  router.handle("notifications.update", {
    args: Schema.Tuple([Schema.String, Options]),
    permission: "notifications",
    run: (caller, [id, asked]) => {
      const entry = shown.get(caller.extension.id)?.get(id);
      if (entry === undefined) return false;
      show(caller.extension, id, { ...entry.options, ...asked });
      return true;
    },
  });
  router.handle("notifications.clear", {
    args: Schema.Tuple([Schema.String]),
    permission: "notifications",
    run: (caller, [id]) => {
      const was = close(caller.extension.id, id);
      if (was) router.emit("notifications.onClosed", () => [id, false], caller.extension.id);
      return was;
    },
  });
  router.handle("notifications.getAll", {
    args: Schema.Tuple([]),
    permission: "notifications",
    run: (caller) =>
      Object.fromEntries(
        [...(shown.get(caller.extension.id)?.keys() ?? [])].map((id) => [id, true]),
      ),
  });
  router.handle("notifications.getPermissionLevel", {
    args: Schema.Tuple([]),
    permission: "notifications",
    run: () => (Notification.isSupported() ? "granted" : "denied"),
  });

  return {
    forget: (extension) => {
      for (const id of shown.get(extension)?.keys() ?? []) close(extension, id);
      shown.delete(extension);
    },
  };
};
