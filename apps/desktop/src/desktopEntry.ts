// SPDX-License-Identifier: AGPL-3.0-or-later

// The Linux desktop entries the app writes: the one that makes it the handler
// of its links, the one that makes it a web browser, and the one that starts
// it as the operator signs in. The
// escaping follows the Desktop Entry Specification as T3 Code applies it
// (MIT, read at c6ca01b3, `apps/desktop/src/app/DesktopLinuxUrlHandler.ts`).

/** A value of a string key: backslash and the control characters it names, escaped. */
const escapeString = (value: string): string =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");

/**
 * One argument of `Exec`, quoted. `Exec` is unescaped as a string first, then
 * unquoted, so the quoting is applied first and the string escaping over it;
 * `%` stands for a field code unless doubled.
 */
const quoteArgument = (value: string): string =>
  escapeString(
    `"${value
      .replaceAll("\\", "\\\\")
      .replaceAll("`", "\\`")
      .replaceAll("$", "\\$")
      .replaceAll('"', '\\"')
      .replaceAll("%", "%%")}"`,
  );

/**
 * A word of `Exec`, quoted only when it must be: `xdg-open` without a desktop
 * environment it knows reads the words as they are written, unquoted (seen
 * with xdg-utils on Ubuntu 26.04), and an old one looks the program up that way.
 */
const execWord = (value: string): string =>
  /[ \t\n"'\\><~|&;$*?#()`]/.test(value)
    ? quoteArgument(value)
    : escapeString(value.replaceAll("%", "%%"));

interface LinkHandlerEntry {
  /** The name a chooser shows. */
  readonly name: string;
  /** The program a link starts, then the arguments it is given before the link. */
  readonly command: ReadonlyArray<string>;
  /** The scheme it handles, without its colon. */
  readonly scheme: string;
}

/**
 * A hidden entry that only handles the app's links: it is not listed among the
 * system's applications, so it never stands beside the app's own launcher.
 * The links it is given arrive as the last argument (`%U`).
 */
export const renderLinkHandlerEntry = ({ name, command, scheme }: LinkHandlerEntry): string =>
  [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeString(name)}`,
    `Exec=${command.map(execWord).join(" ")} %U`,
    "Terminal=false",
    "NoDisplay=true",
    "StartupNotify=false",
    `MimeType=x-scheme-handler/${scheme};`,
    "",
  ].join("\n");

/** The web links the app takes once it is the system's web browser: never a file. */
export const WEB_SCHEMES = ["http", "https"] as const;

/**
 * A hidden entry that opens web links in the app's browser, which the system
 * can name its web browser. It takes `http` and `https` links alone: a tab
 * never shows a file of the computer, so it claims no file type, HTML's
 * included. The links arrive as the last argument (`%U`).
 */
export const renderBrowserEntry = ({ name, command }: Omit<LinkHandlerEntry, "scheme">): string =>
  [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeString(name)}`,
    `Exec=${command.map(execWord).join(" ")} %U`,
    "Terminal=false",
    "NoDisplay=true",
    "StartupNotify=false",
    "Categories=Network;WebBrowser;",
    `MimeType=${WEB_SCHEMES.map((scheme) => `x-scheme-handler/${scheme};`).join("")}`,
    "",
  ].join("\n");

interface AutostartEntry {
  /** The name the desktop's list of startup applications shows. */
  readonly name: string;
  /** The program, then its arguments: the app, started hidden in the tray. */
  readonly command: ReadonlyArray<string>;
}

/**
 * The entry in the user's autostart folder that starts the app as they sign
 * in (the XDG Autostart Specification). It stays listed, so the desktop's own
 * list of startup applications shows it.
 */
export const renderAutostartEntry = ({ name, command }: AutostartEntry): string =>
  [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeString(name)}`,
    `Exec=${command.map(execWord).join(" ")}`,
    "Terminal=false",
    "StartupNotify=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");

interface InstalledAppEntry {
  /** The app's name, as the system's applications list it. */
  readonly name: string;
  /** The program, then its arguments: the app, asked to open the installed app's window. */
  readonly command: ReadonlyArray<string>;
  /** The app's icon file, by its path. */
  readonly icon: string;
}

/**
 * The entry of a site installed as an app (decision 0175), listed among the
 * system's applications under its own name and icon. It starts J3 Bots, or
 * hands the running app the switch, which opens the app's window.
 */
export const renderInstalledAppEntry = ({ name, command, icon }: InstalledAppEntry): string =>
  [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeString(name)}`,
    `Exec=${command.map(execWord).join(" ")}`,
    `Icon=${escapeString(icon)}`,
    "Terminal=false",
    "StartupNotify=true",
    "Categories=Network;",
    "",
  ].join("\n");
