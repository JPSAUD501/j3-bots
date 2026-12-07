// SPDX-License-Identifier: AGPL-3.0-or-later
import { type SecureDns, SecureDnsTemplate } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { type FormEvent, useState } from "react";
import { useI18n } from "../app/context";
import type { DesktopConnections } from "../shell/data";
import { Section, SwitchRow } from "./SettingsSection";
import { Button } from "./ui/button";
import { lineField } from "./ui/field";
import { Select } from "./ui/select";

// How the desktop app looks sites' names up (decision 0161), as Chrome's
// "Use secure DNS" sets it: over an encrypted connection or not, through the
// computer's own DNS service or another.

/** DNS services that answer over HTTPS, as Chrome offers them: their names, and their addresses. */
const SERVICES: ReadonlyArray<{ readonly name: string; readonly template: string }> = [
  { name: "Cloudflare (1.1.1.1)", template: "https://cloudflare-dns.com/dns-query" },
  { name: "Google (Public DNS)", template: "https://dns.google/dns-query{?dns}" },
  { name: "Quad9 (9.9.9.9)", template: "https://dns.quad9.net/dns-query" },
];

const decodeTemplate = Schema.decodeUnknownOption(SecureDnsTemplate);

/** What the list of services shows for `secureDns`: the computer's own, one listed, or another. */
const pickOf = (secureDns: SecureDns): string =>
  secureDns._tag !== "service"
    ? "automatic"
    : SERVICES.some((service) => service.template === secureDns.template)
      ? secureDns.template
      : "custom";

export function ConnectionsSection({ connections }: { connections: DesktopConnections }) {
  const { t } = useI18n();
  const [changing, setChanging] = useState(false);
  const { secureDns } = connections.chosen;
  const saved = pickOf(secureDns);
  /** The list's choice, which can be another service before one is given. */
  const [pick, setPick] = useState(saved);
  const [custom, setCustom] = useState(
    secureDns._tag === "service" && saved === "custom" ? secureDns.template : "",
  );
  const [wrong, setWrong] = useState(false);

  const change = (next: SecureDns) => {
    setChanging(true);
    void connections.change({ secureDns: next }).finally(() => setChanging(false));
  };
  const choose = (value: string) => {
    setPick(value);
    setWrong(false);
    if (value === "automatic") change({ _tag: "automatic" });
    else if (value !== "custom") change({ _tag: "service", template: value });
  };
  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    const template = decodeTemplate(custom.trim());
    if (template._tag === "None") return setWrong(true);
    setWrong(false);
    change({ _tag: "service", template: template.value });
  };

  return (
    <Section title={t("desktopBrowser.connections")}>
      <SwitchRow
        label={t("desktopBrowser.connections.secureDns")}
        hint={t("desktopBrowser.connections.secureDns.hint")}
        checked={secureDns._tag !== "off"}
        readOnly={changing}
        onChange={(on) => {
          setPick("automatic");
          change(on ? { _tag: "automatic" } : { _tag: "off" });
        }}
      />
      {secureDns._tag !== "off" && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("desktopBrowser.connections.service")}
            <Select
              className="max-w-xs"
              value={pick}
              disabled={changing}
              onChange={(event) => choose(event.target.value)}
            >
              <option value="automatic">{t("desktopBrowser.connections.service.automatic")}</option>
              {SERVICES.map((service) => (
                <option key={service.template} value={service.template}>
                  {service.name}
                </option>
              ))}
              <option value="custom">{t("desktopBrowser.connections.service.custom")}</option>
            </Select>
          </label>
          {pick === "custom" && (
            <form className="flex max-w-md gap-2" onSubmit={submitCustom}>
              <input
                className={lineField}
                aria-label={t("desktopBrowser.connections.service.address")}
                aria-invalid={wrong}
                placeholder="https://dns.example/dns-query"
                autoComplete="off"
                spellCheck={false}
                value={custom}
                onChange={(event) => setCustom(event.target.value)}
              />
              <Button type="submit" disabled={changing || custom.trim() === ""}>
                {t("desktopBrowser.connections.service.use")}
              </Button>
            </form>
          )}
          {wrong && (
            <p role="alert" className="text-2xs text-blocked">
              {t("desktopBrowser.connections.service.wrong")}
            </p>
          )}
        </div>
      )}
    </Section>
  );
}
