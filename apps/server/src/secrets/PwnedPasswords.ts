// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the range API is keyed by SHA-1, which only node:crypto gives synchronously.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import packageJson from "../../package.json" with { type: "json" };

// Have I Been Pwned's Pwned Passwords (decision 0176;
// https://haveibeenpwned.com/API/v3#PwnedPasswords): which passwords are
// known from data breaches, asked by k-anonymity. Only the first five hex
// digits of a password's SHA-1 leave the server; the service answers every
// suffix it knows under them, padded with suffixes it does not (count 0), so
// the answer's size says nothing either, and the suffix is compared here.

/** The service's range endpoint: the prefix goes after it, and nothing else. */
export const PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";

/** The app's name alone, as the service asks every client to send one. */
const USER_AGENT = `J3Bots/${packageJson.version} (password checkup)`;

/** How long one range may take before the check counts as not made. */
const RANGE_TIMEOUT = Duration.seconds(10);

/** Far more than a padded range (about 1,000 lines of 40 bytes): a larger answer is not one. */
const MAX_RANGE_BYTES = 1_000_000;

/** The first five upper-case hex digits of a password's SHA-1: all the service is told. */
export const HashPrefix = Schema.String.check(Schema.isPattern(/^[0-9A-F]{5}$/)).pipe(
  Schema.brand("HashPrefix"),
);
export type HashPrefix = typeof HashPrefix.Type;

/** A password's SHA-1, split where the service needs it: the prefix it is told, the suffix kept. */
export const hashOf = (
  password: Redacted.Redacted<string>,
): { readonly prefix: HashPrefix; readonly suffix: string } => {
  const hex = NodeCrypto.createHash("sha1")
    .update(Redacted.value(password), "utf8")
    .digest("hex")
    .toUpperCase();
  return { prefix: HashPrefix.make(hex.slice(0, 5)), suffix: hex.slice(5) };
};

/** One line of a range: a suffix and how many times it was seen in breaches, 0 for padding. */
const RangeLine = Schema.String.check(Schema.isPattern(/^[0-9A-Fa-f]{35}:\d+$/));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(RangeLine));

/** The service could not be asked, or did not answer as it does: the check was not made. */
export class LeakCheckUnavailable extends Schema.TaggedError<LeakCheckUnavailable>()(
  "LeakCheckUnavailable",
  {},
) {
  override get message(): string {
    return "The leaked passwords service could not be reached.";
  }
}

export class PwnedPasswords extends Context.Service<
  PwnedPasswords,
  {
    /**
     * The suffixes under `prefix` of passwords seen in a breach, upper-case;
     * the padding is left out. Fails, never answers an empty set, when the
     * service cannot be asked.
     */
    readonly range: (
      prefix: HashPrefix,
    ) => Effect.Effect<ReadonlySet<string>, LeakCheckUnavailable>;
  }
>()("@j3-bots/server/secrets/PwnedPasswords") {}

/** The suffixes a range's text lists with a count above 0. */
const suffixesIn = (text: string) =>
  Effect.map(
    decodeLines(text.split(/\r?\n/).filter((line) => line !== "")),
    (lines) =>
      new Set(
        lines.flatMap((line) => {
          const [suffix = "", count = "0"] = line.split(":");
          return Number(count) > 0 ? [suffix.toUpperCase()] : [];
        }),
      ),
  );

/** The service over the network. */
export const layer = Layer.effect(
  PwnedPasswords,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const unavailable = () => new LeakCheckUnavailable();
    const range = Effect.fn("PwnedPasswords.range")(
      function* (prefix: HashPrefix) {
        const response = yield* client.execute(
          HttpClientRequest.get(`${PWNED_RANGE_URL}${prefix}`).pipe(
            HttpClientRequest.setHeaders({
              "user-agent": USER_AGENT,
              "add-padding": "true",
              accept: "text/plain",
            }),
          ),
        );
        if (response.status !== 200) return yield* unavailable();
        const text = yield* response.text;
        if (text.length > MAX_RANGE_BYTES) return yield* unavailable();
        return yield* suffixesIn(text);
      },
      Effect.timeout(RANGE_TIMEOUT),
      Effect.mapError(unavailable),
      Effect.scoped,
    );
    return PwnedPasswords.of({ range });
  }),
);
