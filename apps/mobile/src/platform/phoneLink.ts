// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NotificationKind, PhoneAbility } from "@j3-bots/contracts";
import { createI18n, type I18n } from "@j3-bots/i18n";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type NativeModule, requireOptionalNativeModule } from "expo";
import { useEffect, useState } from "react";
import { AppState, Linking, type Permission, PermissionsAndroid, Platform } from "react-native";
import { appScheme } from "../links.ts";
import { shownLanguage, subscribePreferences } from "../preferences.ts";
import type { Session } from "../session.ts";
import { secureCredential } from "./credential.ts";
import { storedCredential } from "./storage.ts";

// The phone's link to its server (decision 0128, `modules/phone-link`): a
// foreground service that keeps a socket open to the server for as long as
// the person keeps it on, over which the server sends this phone's
// notifications while the app is closed. No push service stands between.
// The service keeps the device token itself, so it starts again after the
// phone restarts or the app updates, with no JavaScript running.

/**
 * What a conversation's notification says beside what the server sent
 * (decision 0147): its actions, the person's name in it, how many messages
 * it holds where their words are not shown, `{count}` left for the service
 * to fill, the form for one in `newMessagesOne`, and why a reply was not sent.
 */
interface NativeWords {
  readonly reply: string;
  readonly markRead: string;
  readonly you: string;
  readonly newMessagesOne: string;
  readonly newMessagesOther: string;
  readonly notSent: string;
  readonly notSentGone: string;
  readonly notSentRefused: string;
}

/** What the native module takes to turn the link on. */
interface NativeConfig {
  readonly server: string;
  readonly token: string;
  readonly deviceId: string;
  readonly scheme: string;
  readonly language: string;
  readonly channels: Readonly<Record<NotificationKind, string>>;
  readonly ongoingChannel: string;
  readonly connectedTitle: string;
  readonly connectingTitle: string;
  readonly words: NativeWords;
}

declare class PhoneLinkModule extends NativeModule<{ onStatus: (status: unknown) => void }> {
  link(config: NativeConfig): boolean;
  update(config: NativeConfig): void;
  unlink(): void;
  forget(): void;
  status(): unknown;
  batteryExempt(): boolean;
  askBatteryExemption(): void;
  notificationsAllowed(): boolean;
}

/** The app's own module, on Android only. */
const native = requireOptionalNativeModule<PhoneLinkModule>("J3PhoneLink");

/** Whether this app can keep a link: an Android build with the module. */
export const phoneLinkAvailable = native !== null;

/** Logs a failure no screen shows: the page reads where the link stands again. */
const logUnshown = (message: string, error: unknown) => {
  // @effect-diagnostics-next-line globalConsole:off
  console.warn(message, error);
};

const LinkStatus = Schema.Struct({
  on: Schema.Boolean,
  status: Schema.Literals(["off", "connecting", "connected", "unreadable"]),
  since: Schema.NullOr(Schema.Number),
});
/**
 * Whether the link is on, and whether it is connected now and since when
 * (epoch milliseconds), or on with a sign-in this phone can no longer read.
 */
type LinkStatus = typeof LinkStatus.Type;
const decodeStatus = Schema.decodeUnknownOption(LinkStatus);

const OFF: LinkStatus = { on: false, status: "off", since: null };

const readStatus = (): LinkStatus =>
  native === null ? OFF : Option.getOrElse(decodeStatus(native.status()), () => OFF);

/**
 * The name of the Android channel each kind of notification shows in, its
 * id the kind the server names, so the person can silence one kind alone.
 */
const channelNames = ({ t }: I18n): Record<NotificationKind, string> => ({
  message: t("notification.channel.message"),
  question: t("notification.channel.question"),
  approval: t("notification.channel.approval"),
  "secret-request": t("notification.channel.secret"),
  "browser-help": t("notification.channel.browserHelp"),
  connector: t("notification.channel.connector"),
});

/**
 * The words of a conversation's notification. The service fills `{count}`
 * and takes the form for one for a single message: in each of the app's
 * languages, one is the form for 1 alone among the counts it shows.
 */
const messagingWords = ({ t }: I18n): NativeWords => ({
  reply: t("notification.reply"),
  markRead: t("notification.markRead"),
  you: t("notification.you"),
  newMessagesOne: t("notification.newMessages.one", { count: "{count}" }),
  newMessagesOther: t("notification.newMessages.other", { count: "{count}" }),
  notSent: t("notification.notSent"),
  notSentGone: t("notification.notSent.gone"),
  notSentRefused: t("notification.notSent.refused"),
});

/**
 * The link's config for the pairing the phone holds now, in the language the
 * app shows; null without one, or without the app's link scheme.
 */
const configNow = async (): Promise<NativeConfig | null> => {
  const scheme = appScheme();
  const stored = await Effect.runPromise(
    storedCredential(secureCredential).pipe(Effect.orElseSucceed(() => Option.none())),
  );
  if (scheme === null || Option.isNone(stored)) return null;
  const language = shownLanguage();
  const i18n = createI18n(language);
  const { t } = i18n;
  return {
    server: new URL(stored.value.server).origin,
    token: stored.value.token,
    deviceId: stored.value.deviceId,
    scheme,
    language,
    channels: channelNames(i18n),
    ongoingChannel: t("phone.link.channel"),
    connectedTitle: t("phone.link.connected"),
    connectingTitle: t("phone.link.connecting"),
    words: messagingWords(i18n),
  };
};

/** Gives a link that is on the config as it is now: a new language, or a pairing made anew. */
const refresh = (): void => {
  if (native === null || !readStatus().on) return;
  configNow().then(
    (config) => {
      if (config !== null) native.update(config);
    },
    (error: unknown) => logUnshown("The phone's link could not be brought up to date.", error),
  );
};

/**
 * Keeps a link that is on current for as long as the app runs: as the app
 * starts, which starts a service Android ended, when a pairing opens, when
 * the person chooses another language, and when the app returns to the
 * foreground, with the phone's language maybe changed meanwhile.
 */
export const keepPhoneLink = (session: Session): void => {
  if (native === null) return;
  session.state.subscribe(() => {
    if (session.state.get()._tag === "open") refresh();
  });
  subscribePreferences(refresh);
  AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  refresh();
};

/**
 * Ends the link for a pairing the phone left, with the notifications that
 * came through it: the server no longer knows the device. Never fails.
 */
export const forgetPhoneLink = (): void => native?.forget();

/** Whether the phone shows the app's notifications: allowed, not asked yet, or refused for good. */
type NotificationAccess = "granted" | "undecided" | "blocked";

/** Android asks for the permission from Android 13 on; before, notifications are on unless turned off. */
const asksPermission =
  Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33;

const readAccess = async (): Promise<NotificationAccess> => {
  if (native?.notificationsAllowed() === true) return "granted";
  if (!asksPermission) return "blocked";
  const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  // Not granted yet the system says they are off: refused, maybe only once.
  return granted ? "blocked" : "undecided";
};

/**
 * Asks to allow the app's notifications, in Android's dialog; once refused
 * for good, the system shows no dialog, so it opens the app's page in the
 * system's settings instead.
 */
const askAccess = async (): Promise<NotificationAccess> => {
  if (native?.notificationsAllowed() === true) return "granted";
  if (asksPermission) {
    const answer = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    if (answer === PermissionsAndroid.RESULTS.GRANTED) return "granted";
    if (answer === PermissionsAndroid.RESULTS.DENIED) return "undecided";
  }
  await Linking.openSettings();
  return "blocked";
};

/** Whether Android lets the app use an ability: allowed, or refused now or for good. */
export type AbilityAccess = "granted" | "refused" | "blocked";

const version = typeof Platform.Version === "number" ? Platform.Version : 0;
const { PERMISSIONS } = PermissionsAndroid;

/**
 * The permissions each ability asks Android for, in the dialogs asked one
 * after another, and those of each that are enough: either, for photos on
 * Android 14 and later, where the person may pick only some.
 */
const askedFor = (ability: PhoneAbility): ReadonlyArray<ReadonlyArray<Permission>> => {
  switch (ability) {
    case "calendar":
      return [[PERMISSIONS.READ_CALENDAR, PERMISSIONS.WRITE_CALENDAR]];
    case "contacts":
      return [[PERMISSIONS.READ_CONTACTS, PERMISSIONS.WRITE_CONTACTS]];
    case "photos":
      if (version >= 34) {
        return [[PERMISSIONS.READ_MEDIA_IMAGES, PERMISSIONS.READ_MEDIA_VISUAL_USER_SELECTED]];
      }
      return [[version >= 33 ? PERMISSIONS.READ_MEDIA_IMAGES : PERMISSIONS.READ_EXTERNAL_STORAGE]];
    case "location":
      // Android asks for location all the time only after it is allowed while the app is open.
      return version >= 29
        ? [
            [PERMISSIONS.ACCESS_FINE_LOCATION, PERMISSIONS.ACCESS_COARSE_LOCATION],
            [PERMISSIONS.ACCESS_BACKGROUND_LOCATION],
          ]
        : [[PERMISSIONS.ACCESS_FINE_LOCATION, PERMISSIONS.ACCESS_COARSE_LOCATION]];
    case "clipboard":
      return [];
  }
};

/** Whether a dialog's permissions allowed are enough: one of them for photos and location, else all. */
const enough = (ability: PhoneAbility, allowed: ReadonlyArray<boolean>): boolean =>
  ability === "photos" || ability === "location"
    ? allowed.includes(true)
    : !allowed.includes(false);

/** Whether Android lets the app use the ability now, as a bot's call needs it with the app closed. */
export const abilityAllowed = async (ability: PhoneAbility): Promise<boolean> => {
  for (const dialog of askedFor(ability)) {
    const allowed = await Promise.all(
      dialog.map((permission) => PermissionsAndroid.check(permission)),
    );
    if (!enough(ability, allowed)) return false;
  }
  return true;
};

/** Opens the app's page in Android's settings, where the person takes back what they allowed. */
export const openAndroidSettings = (): void => void Linking.openSettings();

/**
 * Asks Android for what the ability needs, in its dialogs. Once refused for
 * good, Android shows no dialog: it opens the app's page in the system's
 * settings instead.
 */
export const askAbility = async (ability: PhoneAbility): Promise<AbilityAccess> => {
  for (const dialog of askedFor(ability)) {
    const answered = await PermissionsAndroid.requestMultiple([...dialog]);
    const answers = dialog.map((permission) => answered[permission] ?? "denied");
    const allowed = answers.map((answer) => answer === PermissionsAndroid.RESULTS.GRANTED);
    if (enough(ability, allowed)) continue;
    if (answers.includes(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)) {
      await Linking.openSettings();
      return "blocked";
    }
    return "refused";
  }
  return "granted";
};

/** The link as the Celular page shows it, and what the person can do there. */
export interface PhoneLink {
  readonly status: LinkStatus;
  readonly notifications: NotificationAccess;
  /** The last turn on failed: this phone could not keep the link's sign-in. */
  readonly failed: boolean;
  /** Whether Android leaves the app out of its battery optimization. */
  readonly batteryExempt: boolean;
  /** Turns the link on, asking first to allow notifications; again, with a sign-in it can read. */
  readonly turnOn: () => void;
  readonly turnOff: () => void;
  readonly allowNotifications: () => void;
  readonly exemptFromBattery: () => void;
}

/**
 * The link for the Celular page, read again as it changes, and each time the
 * app comes back to the foreground, as from the system's settings, where the
 * person may have allowed notifications or the battery exemption. Null in a
 * build without the link.
 */
export function usePhoneLink(): PhoneLink | null {
  const [status, setStatus] = useState(readStatus);
  const [notifications, setNotifications] = useState<NotificationAccess>("undecided");
  const [failed, setFailed] = useState(false);
  const [batteryExempt, setBatteryExempt] = useState(() => native?.batteryExempt() ?? false);
  useEffect(() => {
    if (native === null) return;
    const read = () => {
      setStatus(readStatus());
      setBatteryExempt(native.batteryExempt());
      readAccess().then(setNotifications, (error: unknown) =>
        logUnshown("Whether this phone shows notifications could not be read.", error),
      );
    };
    read();
    const statusChanges = native.addListener("onStatus", (next) =>
      setStatus(Option.getOrElse(decodeStatus(next), () => OFF)),
    );
    const returns = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => {
      statusChanges.remove();
      returns.remove();
    };
  }, []);
  if (native === null) return null;
  const ask = () =>
    askAccess().then(
      (access) => {
        setNotifications(access);
        return access;
      },
      (error: unknown) => {
        logUnshown("Notifications could not be allowed on this phone.", error);
        return "undecided" as const;
      },
    );
  return {
    status,
    notifications,
    failed,
    batteryExempt,
    turnOn: () => {
      void ask().then(async () => {
        const config = await configNow();
        if (config === null) return;
        setFailed(!native.link(config));
        setStatus(readStatus());
      });
    },
    turnOff: () => {
      native.unlink();
      setFailed(false);
      setStatus(OFF);
    },
    allowNotifications: () => void ask(),
    exemptFromBattery: () => native.askBatteryExemption(),
  };
}
