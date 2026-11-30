// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PairingFailure, ServerAddressProblem, UnpairedReason } from "@j3-bots/client-runtime";
import { clockTime } from "@j3-bots/client-runtime/presentation";
import { useReadable } from "@j3-bots/client-runtime/react";
import { PairingLink, type PairingLinkTarget } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Device from "expo-device";
import { type ComponentRef, type Ref, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { Text, TextInput } from "../text.tsx";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { QrScanner } from "../components/QrScanner.tsx";
import { useI18n } from "../i18n.ts";
import { session } from "../platform/platform.ts";
import { phoneTimeZone } from "../platform/timeZone.ts";
import { bigFieldClass, BigButton, Cast, StepTitle } from "../onboarding/parts.tsx";
import { Button } from "../ui.tsx";
import { pairLinks, takePairLink } from "../pairingLinks.ts";

const decodeLink = Schema.decodeUnknownOption(PairingLink);

type Problem =
  | { readonly _tag: "address"; readonly problem: ServerAddressProblem }
  | { readonly _tag: "failed"; readonly reason: PairingFailure };

type FormState =
  | { readonly _tag: "editing" }
  | { readonly _tag: "pairing" }
  | { readonly _tag: "refused"; readonly problem: Problem };

/**
 * What a pairing that went wrong says: `address` is the server it was for,
 * and `invalidCode` what a wrong or expired code says, which depends on
 * where the code came from.
 */
const problemTextOf = (
  problem: Problem,
  i18n: I18n,
  { address, invalidCode }: { readonly address: string; readonly invalidCode: string },
): string => {
  const { t } = i18n;
  if (problem._tag === "address") {
    return problem.problem === "needs-https"
      ? t("server.needsHttps")
      : t("server.invalid", { command: "j3-bots pair" });
  }
  const reason = problem.reason;
  switch (reason._tag) {
    case "invalid-code":
      return invalidCode;
    case "rate-limited":
      return t("pairing.rateLimited", {
        time: clockTime(reason.retryAt, {
          i18n,
          timeZone: phoneTimeZone() ?? "UTC",
          now: DateTime.nowUnsafe(),
        }),
      });
    case "unreachable":
      return t("pairing.unreachable");
    case "incompatible-server":
      return t("gate.incompatible.appBody", { address });
    case "storage-failed":
      return t("pairing.storageFailed.mobile");
  }
};

/** The name the operator sees for this phone in their list of devices, until they change it. */
const defaultDeviceName = () => Device.deviceName ?? Device.modelName ?? "";

function Field({
  ref,
  ...props
}: {
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly invalid: boolean;
  readonly kind: "address" | "code" | "name";
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-medium text-foreground">{props.label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={props.label}
        aria-invalid={props.invalid}
        value={props.value}
        onChangeText={props.onChange}
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize={
          props.kind === "code" ? "characters" : props.kind === "name" ? "sentences" : "none"
        }
        keyboardType={props.kind === "address" ? "url" : "default"}
        textContentType={props.kind === "code" ? "oneTimeCode" : "none"}
        maxLength={props.kind === "address" ? 2048 : props.kind === "code" ? 24 : 200}
        face={props.kind === "name" ? "text" : "mono"}
        className={`${bigFieldClass} text-lg ${props.invalid ? "border-blocked" : "border-transparent focus:border-foreground"} ${props.kind === "code" ? "text-center tracking-widest" : ""}`}
      />
    </View>
  );
}

/**
 * The first screen on a new phone: where J3 Bots runs, the code from
 * `j3-bots pair` or a paired device, and a name for this phone. Once paired,
 * the app opens by itself.
 */
export function PairingScreen(props: {
  /** The server the app last ran a client for, which the address starts with. */
  readonly server: URL | null;
  /** Why this phone has no credential, said above the form unless it never had one. */
  readonly reason: UnpairedReason;
}) {
  // A pairing link waits until the operator answers it. Connect takes it as it
  // is pressed, and this screen keeps what it asked about, so a phone it pairs
  // never takes it for a link that came once it was paired.
  const link = useReadable(pairLinks);
  const [held, setHeld] = useState<PairingLinkTarget | null>(null);
  const asked = held ?? (link?._tag === "pair" ? link.target : null);
  if (asked !== null) {
    return (
      <ConnectFromLink
        key={`${asked.server} ${asked.code}`}
        target={asked}
        onConnecting={() => {
          setHeld(asked);
          takePairLink();
        }}
        onCancel={() => {
          setHeld(null);
          takePairLink();
        }}
      />
    );
  }
  return <PairingForm {...props} unreadableLink={link?._tag === "unreadable"} />;
}

/**
 * A pairing link the phone was opened at, as a web page sets the app up:
 * "Connect to this server?", with the server it names and a name for this
 * phone, and nothing connects until the operator presses Connect.
 */
function ConnectFromLink({
  target,
  onConnecting,
  onCancel,
}: {
  readonly target: PairingLinkTarget;
  /** Connect was pressed: the link is answered, whatever pairing then says. */
  readonly onConnecting: () => void;
  readonly onCancel: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(defaultDeviceName);
  const [state, setState] = useState<FormState>({ _tag: "editing" });
  const busy = state._tag === "pairing";
  const ready = name.trim() !== "" && !busy;

  const connect = () => {
    if (!ready) return;
    onConnecting();
    setState({ _tag: "pairing" });
    void session
      .pair({ address: target.server, code: target.code, deviceName: name.trim() })
      .then((outcome) => {
        // Paired, the app opens by itself.
        if (outcome._tag !== "paired") setState({ _tag: "refused", problem: outcome });
      });
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      className="flex-1 bg-background"
      contentContainerClassName="grow items-center justify-center gap-5 px-6"
      contentContainerStyle={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}
    >
      <Cast compact />
      <View className="gap-2">
        <StepTitle>{t("links.connect.title")}</StepTitle>
        <Text className="text-center text-lg text-muted-foreground">{t("links.connect.body")}</Text>
      </View>
      <Text
        face="mono"
        className="w-full max-w-sm rounded-lg bg-muted px-4 py-3 text-lg text-foreground"
      >
        {target.server}
      </Text>
      <View className="w-full max-w-sm gap-4">
        <Field
          kind="name"
          label={t("pairing.deviceName")}
          value={name}
          onChange={setName}
          invalid={false}
        />
        <BigButton
          label={busy ? t("links.connect.connecting") : t("links.connect.submit")}
          onPress={connect}
          disabled={!ready}
        />
        <Text
          accessibilityLiveRegion="polite"
          role="alert"
          className="min-h-10 text-center text-sm text-blocked"
        >
          {state._tag === "refused"
            ? problemTextOf(state.problem, i18n, {
                address: target.server,
                invalidCode: t("links.expired"),
              })
            : ""}
        </Text>
        <Button
          variant="quiet"
          label={t("links.connect.cancel")}
          disabled={busy}
          onPress={onCancel}
        />
      </View>
    </ScrollView>
  );
}

/** The pairing form: the server's address, the code and a name for this phone. */
function PairingForm(props: {
  readonly server: URL | null;
  readonly reason: UnpairedReason;
  /** A pairing link the app could not read opened it, which is said above the form. */
  readonly unreadableLink: boolean;
}) {
  const i18n = useI18n();
  const { t, parts } = i18n;
  const insets = useSafeAreaInsets();
  const [address, setAddress] = useState(props.server?.origin ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState(defaultDeviceName);
  const [state, setState] = useState<FormState>({ _tag: "editing" });
  const [scanning, setScanning] = useState(false);
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);

  // A lockout only shows its time: the server enforces it, and the operator
  // can lift it on the host before then, so Pair stays available.
  const busy = state._tag === "pairing";
  const ready = address.trim() !== "" && code.trim() !== "" && name.trim() !== "" && !busy;

  const problemText = (problem: Problem): string =>
    problemTextOf(problem, i18n, { address: address.trim(), invalidCode: t("pairing.invalid") });

  const submit = () => {
    if (!ready) return;
    // A link that could not be read is answered by pairing another way.
    takePairLink();
    setState({ _tag: "pairing" });
    void session.pair({ address, code: code.trim(), deviceName: name.trim() }).then((outcome) => {
      if (outcome._tag === "paired") return;
      setState({ _tag: "refused", problem: outcome });
      // A wrong or expired code is selected, ready to type the next one over it.
      if (outcome._tag === "failed" && outcome.reason._tag === "invalid-code") {
        codeField.current?.focus();
        codeField.current?.setSelection(0, code.length);
      }
    });
  };

  const problem = state._tag === "refused" ? state.problem : null;
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="flex-1 bg-background"
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="grow items-center justify-center gap-5 px-6"
        contentContainerStyle={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}
      >
        <Cast compact />
        <View className="gap-2">
          <StepTitle>{t("pairing.title")}</StepTitle>
          <Text className="text-center text-lg text-muted-foreground">
            {parts("pairing.body", {
              command: (
                <Text key="command" face="mono" className="text-foreground">
                  j3-bots pair
                </Text>
              ),
            })}
          </Text>
        </View>
        {props.unreadableLink && (
          <Text
            role="alert"
            className="w-full rounded-lg bg-muted px-4 py-3 text-sm text-foreground"
          >
            {t("links.unreadable")}
          </Text>
        )}
        {props.reason !== "new" && (
          <Text className="w-full rounded-lg bg-muted px-4 py-3 text-sm text-foreground">
            {props.reason === "signed-out" ? t("pairing.signedOut") : t("pairing.stillListed")}
          </Text>
        )}
        <View className="w-full max-w-sm gap-4">
          {/* The QR code another device shows carries the address and the code, so neither is typed. */}
          <Button
            variant="outline"
            label={t("pairing.scan")}
            disabled={busy}
            onPress={() => setScanning(true)}
          />
          <Field
            kind="address"
            label={t("server.address")}
            value={address}
            onChange={setAddress}
            invalid={problem?._tag === "address"}
          />
          <Field
            ref={codeField}
            kind="code"
            label={t("pairing.code")}
            value={code}
            onChange={(typed) => {
              setCode(typed);
              // A new code is a new attempt: the last answer, a lockout's time
              // included, no longer describes it.
              if (state._tag === "refused") setState({ _tag: "editing" });
            }}
            invalid={problem?._tag === "failed" && problem.reason._tag === "invalid-code"}
          />
          <Field
            kind="name"
            label={t("pairing.deviceName")}
            value={name}
            onChange={setName}
            invalid={false}
          />
          <BigButton
            label={state._tag === "pairing" ? t("pairing.pairing") : t("pairing.submit")}
            onPress={submit}
            disabled={!ready}
          />
          {/* Room for two lines is held while there is no answer, so a refusal does not move the form. */}
          <Text
            accessibilityLiveRegion="polite"
            role="alert"
            className="min-h-10 text-center text-sm text-blocked"
          >
            {problem === null ? "" : problemText(problem)}
          </Text>
        </View>
      </ScrollView>
      {scanning && (
        <QrScanner
          decode={decodeLink}
          words={{
            title: t("pairing.scan.title"),
            wrongCode: t("pairing.scan.notPairing"),
            refused: t("pairing.scan.refused"),
            denied: t("pairing.scan.denied"),
          }}
          onClose={() => setScanning(false)}
          onScanned={(target) => {
            setScanning(false);
            setAddress(target.server);
            setCode(target.code);
            if (state._tag === "refused") setState({ _tag: "editing" });
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}
