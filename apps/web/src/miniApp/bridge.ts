// SPDX-License-Identifier: AGPL-3.0-or-later
import { TELEGRAM_WEB_ORIGIN } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Telegram's side of a Mini App (decision 0136), spoken by J3 Bots itself:
// the page loads no script of Telegram's. What Telegram opens the page with,
// and the events the two send each other, as Telegram's own script speaks
// them (**Read**, telegram-web-app.js and "Web events", core.telegram.org,
// 2026-11-30). Telegram's apps take a Mini App's events through
// `TelegramWebviewProxy` and give theirs to `Telegram.WebView.receiveEvent`;
// Telegram Web frames the page, and the two speak through `postMessage`.

/** A Mini App's appearance, as Telegram's colors give it. */
export type TelegramAppearance = "light" | "dark";

/** What Telegram opened the page with, after `#` in its address. */
export interface Launch {
  /** Telegram's proof of who opened the page, for which bot; null when Telegram did not open it. */
  readonly initData: string | null;
  /** The appearance of Telegram's colors; null when it gave none. */
  readonly appearance: TelegramAppearance | null;
}

const ThemeParams = Schema.Struct({ bg_color: Schema.optionalKey(Schema.String) });
const decodeThemeParams = Schema.decodeUnknownOption(Schema.fromJsonString(ThemeParams));

/** A `#rrggbb` color's appearance, as Telegram's script judges a background's. */
const appearanceOf = (color: string | undefined): TelegramAppearance | null => {
  if (color === undefined || !/^#[0-9a-f]{6}$/i.test(color)) return null;
  const channel = (at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  const brightness = Math.sqrt(
    0.299 * channel(1) ** 2 + 0.587 * channel(3) ** 2 + 0.114 * channel(5) ** 2,
  );
  return brightness < 120 ? "dark" : "light";
};

/** What Telegram opened the page with, from the part of its address after `#`. */
export const launchOf = (hash: string): Launch => {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const initData = params.get("tgWebAppData");
  const theme = decodeThemeParams(params.get("tgWebAppThemeParams"));
  return {
    initData: initData === null || initData === "" ? null : initData,
    appearance: Option.match(theme, {
      onNone: () => null,
      onSome: (colors) => appearanceOf(colors.bg_color),
    }),
  };
};

/** The events this page sends Telegram, with what each carries. */
export type MiniAppEvent =
  | { readonly eventType: "web_app_ready" }
  | { readonly eventType: "web_app_expand" }
  | {
      readonly eventType: "web_app_setup_back_button";
      readonly eventData: { readonly is_visible: boolean };
    }
  | { readonly eventType: "web_app_open_link"; readonly eventData: { readonly url: string } };

/** The events of Telegram's this page acts on. */
export type TelegramEvent =
  | { readonly _tag: "back" }
  | { readonly _tag: "appearance"; readonly appearance: TelegramAppearance };

interface WebviewProxy {
  readonly postEvent: (eventType: string, eventData?: string) => void;
}

declare global {
  interface Window {
    /** Telegram's apps' receiver of a Mini App's events. */
    TelegramWebviewProxy?: WebviewProxy;
    /** Where Telegram's apps give a Mini App their events. */
    Telegram?: { WebView?: { receiveEvent?: (eventType: string, eventData: unknown) => void } };
  }
}

/** Sends `event` to Telegram: false outside Telegram, where it goes nowhere. */
export const postEvent = (event: MiniAppEvent): boolean => {
  const data = "eventData" in event ? event.eventData : undefined;
  const proxy = window.TelegramWebviewProxy;
  if (proxy !== undefined) {
    proxy.postEvent(event.eventType, data === undefined ? undefined : JSON.stringify(data));
    return true;
  }
  if (window.parent === window) return false;
  // Telegram Web frames the page: only it is told.
  window.parent.postMessage(
    JSON.stringify({ eventType: event.eventType, eventData: data }),
    TELEGRAM_WEB_ORIGIN,
  );
  return true;
};

/** Opens `url` outside the Mini App: in the browser Telegram opens links in. */
export const openLink = (url: URL): void => {
  if (!postEvent({ eventType: "web_app_open_link", eventData: { url: url.href } })) {
    window.open(url.href, "_blank", "noopener,noreferrer");
  }
};

const ThemeChanged = Schema.Struct({ theme_params: ThemeParams });
const decodeThemeChanged = Schema.decodeUnknownOption(ThemeChanged);
const FramedEvent = Schema.Struct({
  eventType: Schema.String,
  eventData: Schema.optional(Schema.Unknown),
});
const decodeFramed = Schema.decodeUnknownOption(Schema.fromJsonString(FramedEvent));

/** The event of Telegram's this page acts on, or null for any other. */
const telegramEventOf = (eventType: string, eventData: unknown): TelegramEvent | null => {
  switch (eventType) {
    case "back_button_pressed":
      return { _tag: "back" };
    case "theme_changed": {
      const appearance = Option.flatMapNullishOr(decodeThemeChanged(eventData), (changed) =>
        appearanceOf(changed.theme_params.bg_color),
      );
      return Option.isSome(appearance)
        ? { _tag: "appearance", appearance: appearance.value }
        : null;
    }
    default:
      return null;
  }
};

const listeners = new Set<(event: TelegramEvent) => void>();
const dispatch = (eventType: string, eventData: unknown) => {
  const event = telegramEventOf(eventType, eventData);
  if (event === null) return;
  for (const listener of listeners) listener(event);
};

let listening = false;
const listen = () => {
  if (listening) return;
  listening = true;
  window.Telegram = {
    ...window.Telegram,
    WebView: { ...window.Telegram?.WebView, receiveEvent: dispatch },
  };
  window.addEventListener("message", (message) => {
    if (message.source !== window.parent || message.origin !== TELEGRAM_WEB_ORIGIN) return;
    const framed = decodeFramed(message.data);
    if (Option.isSome(framed)) dispatch(framed.value.eventType, framed.value.eventData);
  });
};

/** Calls `listener` with each event of Telegram's this page acts on. Returns the function that stops it. */
export const onTelegramEvent = (listener: (event: TelegramEvent) => void): (() => void) => {
  listen();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
