// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { Dialog } from "@base-ui/react/dialog";
import type { ProfileChanges, SettingsChange, SettingsSave } from "@j3-bots/client-runtime";
import { AiSessionProvider } from "@j3-bots/client-runtime/react";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { type EngineStatus, ProviderId, type ProviderStatus } from "@j3-bots/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import { useSampleSource } from "../../gallery/sampleSource";
import type { SettingsAsked } from "./place";
import type { SettingsData } from "./props";
import { SettingsPanel } from "./SettingsPanel";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

vi.mock("../../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
  setLanguage: vi.fn(),
}));

let root: Root;
let container: HTMLElement;
/** What Settings asked to save, in order, and how the server answers. */
let asked: Array<SettingsChange["changes"]>;
let answer: Promise<boolean>;
const notSaved = vi.fn<() => void>();

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  asked = [];
  answer = Promise.resolve(true);
  notSaved.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

/** The sample's Settings, opened at `at`, as a phone shows it unless `wide`; `server` is what it says instead. */
function Panel({
  at,
  profile,
  server,
  wide = false,
}: {
  at: SettingsPlace | null;
  profile?: SettingsSave<ProfileChanges>;
  server?: (sample: SettingsData) => Partial<SettingsData>;
  wide?: boolean;
}) {
  const { data, intents } = useSampleSource();
  const [place, setPlace] = useState<SettingsAsked | null>(at);
  return (
    <AiSessionProvider>
      <Dialog.Root>
        <SettingsPanel
          data={{
            ...data,
            ...server?.(data),
            settingsPlace: place,
            settingsSaves:
              profile === undefined ? data.settingsSaves : { ...data.settingsSaves, profile },
          }}
          intents={{
            ...intents,
            showSettingsPlace: setPlace,
            updateSettings: ({ changes }) => {
              asked.push(changes);
              return answer;
            },
            settingNotSaved: notSaved,
          }}
          titleId="settings"
          wide={wide}
        />
      </Dialog.Root>
    </AiSessionProvider>
  );
}

const show = (at: SettingsPlace | null, profile?: SettingsSave<ProfileChanges>) =>
  act(async () =>
    root.render(<Panel at={at} {...(profile === undefined ? undefined : { profile })} />),
  );

const found = <E extends Element>(selector: string): E => {
  const element = container.querySelector<E>(selector);
  if (element === null) throw new Error(`Nothing at ${selector}`);
  return element;
};
/** The place's own name; the dialog's title is the other `h2`. */
const heading = () => found<HTMLElement>('h2[tabindex="-1"]');
const control = <E extends HTMLElement>(setting: string, tag: string) =>
  found<E>(`[data-setting="${setting}"] ${tag}`);
const click = (element: HTMLElement) => act(async () => element.click());
const press = (on: HTMLElement, type: "keydown" | "keyup", key: string) =>
  on.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));

/** Types `text` in `field` as the person would, which React hears as a change. */
const type = (field: HTMLInputElement, text: string) =>
  act(async () => {
    Reflect.set(HTMLInputElement.prototype, "value", text, field);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

const general: SettingsPlace = { page: "general", sub: null };

describe("a secret opened from Password Checkup", () => {
  it("is a place of its own, and Back returns to its row there", async () => {
    await show({ page: "secrets", sub: { _tag: "checkup" } });
    const row = found<HTMLElement>('[data-place^="secrets/secret/"]');
    const opened = row.dataset["place"];
    await click(row);
    expect(heading().textContent).toBe("support-desk");
    expect(document.activeElement).toBe(heading());
    await click(found('[aria-label="Back to Password Checkup"]'));
    expect(heading().textContent).toBe("Password Checkup");
    expect(found<HTMLElement>(":focus").dataset["place"]).toBe(opened);
  });
});

describe("the time zone", () => {
  /** Moves the closed list to `zone`, as a key held or a letter does in Chrome. */
  const step = (list: HTMLSelectElement, zone: string) =>
    act(() => {
      press(list, "keydown", "ArrowDown");
      list.value = zone;
      list.dispatchEvent(new Event("change", { bubbles: true }));
      press(list, "keyup", "ArrowDown");
    });

  it("is saved once by the keyboard, as the person leaves the list, and at once when picked", async () => {
    await show(general);
    const list = control<HTMLSelectElement>("timeZone", "select");
    list.focus();
    step(list, "Europe/Lisbon");
    step(list, "Europe/London");
    expect(asked).toEqual([]);
    expect(list.value).toBe("Europe/London");
    await act(async () => list.blur());
    expect(asked).toEqual([{ timeZone: "Europe/London" }]);

    await act(async () => {
      list.value = "Asia/Tokyo";
      list.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(asked).toEqual([{ timeZone: "Europe/London" }, { timeZone: "Asia/Tokyo" }]);
  });
});

describe("a name the server refused", () => {
  const refused = { _tag: "failed", changes: { operatorName: "Ana Clara" } } as const;

  it("is in the field again, and goes again with Enter but not by leaving it alone", async () => {
    await show(general, refused);
    const field = control<HTMLInputElement>("name", "input");
    expect(field.value).toBe("Ana Clara");
    expect(found('[data-setting="name"]').textContent).toContain("Not saved");
    field.focus();
    await act(async () => field.blur());
    expect(asked).toEqual([]);
    await act(async () => {
      press(field, "keydown", "Enter");
    });
    expect(asked).toEqual([{ operatorName: "Ana Clara" }]);
  });
});

describe("a change that is not saved", () => {
  it("is said by the app only once its page is gone", async () => {
    answer = Promise.resolve(false);
    await show(general);
    await click(control("suggestReplies", '[role="switch"]'));
    expect(asked).toHaveLength(1);
    expect(notSaved).not.toHaveBeenCalled();

    let refuse = (_saved: boolean) => {};
    answer = new Promise((resolve) => {
      refuse = resolve;
    });
    await click(control("suggestReplies", '[role="switch"]'));
    await click(found('[aria-label="All settings"]'));
    await act(async () => refuse(false));
    expect(notSaved).toHaveBeenCalledTimes(1);
  });
});

describe("a setting found by the search", () => {
  it("opens on its page with the keyboard on its control, and Back returns to what was found", async () => {
    await show(null);
    const field = found<HTMLInputElement>('input[type="search"]');
    field.focus();
    await type(field, "filler");
    await act(async () => {
      press(field, "keydown", "Enter");
    });
    expect(heading().textContent).toBe("Words and corrections");
    expect(document.activeElement).toBe(control("voiceFillers", '[role="switch"]'));

    await click(found('[aria-label="Search results"]'));
    expect(found<HTMLInputElement>('input[type="search"]').value).toBe("filler");
    expect(found('[role="option"]').textContent).toContain("Remove filler words");
  });

  it("leaves the keyboard where the person went on typing when its row comes late", async () => {
    const render = (server?: () => Partial<SettingsData>) =>
      act(async () =>
        root.render(<Panel at={null} wide {...(server === undefined ? undefined : { server })} />),
      );
    await render(() => ({ settings: null }));
    const field = found<HTMLInputElement>('input[type="search"]');
    field.focus();
    await type(field, "time zone");
    await act(async () => {
      press(field, "keydown", "Enter");
    });
    expect(heading().textContent).toBe("General");
    await act(async () => {
      press(field, "keydown", "d");
    });
    await render();
    control("timeZone", "select");
    expect(document.activeElement).toBe(field);
  });
});

describe("an account's page", () => {
  it("keeps what was typed while the engine starts again, and closes once the account is gone", async () => {
    const providerId = ProviderId.make("claude-code");
    const render = (engine: Partial<EngineStatus>) =>
      act(async () =>
        root.render(
          <Panel
            at={{ page: "accounts", sub: { _tag: "account", providerId } }}
            server={({ engine: sample }) => ({ engine: sample && { ...sample, ...engine } })}
          />,
        ),
      );
    const account: ProviderStatus = {
      id: providerId,
      name: "Claude Code",
      harness: "claude-code",
      status: { _tag: "ready" },
      models: [],
      usage: [],
      setup: {
        enabled: true,
        added: false,
        binaryPath: null,
        launchArguments: "",
        home: "/home/ana/.j3-bots/providers/claude-code",
      },
    };
    const name = () => found<HTMLInputElement>("form input");
    await render({ providers: [account] });
    await type(name(), "Work");
    await render({ state: { _tag: "starting" }, providers: [] });
    expect(name().value).toBe("Work");
    expect(name().readOnly).toBe(true);
    await render({ providers: [account] });
    expect(name().value).toBe("Work");
    expect(name().readOnly).toBe(false);
    await render({ providers: [] });
    expect(heading().textContent).toBe("AI accounts");
  });
});
