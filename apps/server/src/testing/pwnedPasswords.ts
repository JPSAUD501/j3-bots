// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  hashOf,
  type HashPrefix,
  LeakCheckUnavailable,
  PwnedPasswords,
} from "../secrets/PwnedPasswords.ts";

/**
 * The leaked passwords service in memory: it knows the passwords a test
 * breaches, answers as the real one does from their hashes, and can be made
 * unreachable. The real one's requests are tested over a fake network
 * (`PwnedPasswords.test.ts`).
 */
export class TestPwnedPasswords extends Context.Service<
  TestPwnedPasswords,
  {
    /** These passwords are known from a breach from now on. */
    readonly breach: (...passwords: ReadonlyArray<string>) => Effect.Effect<void>;
    /** Whether the service answers from now on. */
    readonly setReachable: (reachable: boolean) => Effect.Effect<void>;
    /** Every prefix asked so far, in order. */
    readonly asked: Effect.Effect<ReadonlyArray<HashPrefix>>;
  }
>()("@j3-bots/server/testing/pwnedPasswords/TestPwnedPasswords") {}

/** A service that knows no breached password and answers, until a test says otherwise. */
export const layer = Layer.effectContext(
  Effect.sync(() => {
    const breached = new Set<string>();
    const asked: Array<HashPrefix> = [];
    let reachable = true;
    const service = PwnedPasswords.of({
      range: (prefix) =>
        Effect.suspend(() => {
          asked.push(prefix);
          if (!reachable) return Effect.fail(new LeakCheckUnavailable());
          const found = new Set<string>();
          for (const password of breached) {
            const hash = hashOf(Redacted.make(password));
            if (hash.prefix === prefix) found.add(hash.suffix);
          }
          return Effect.succeed(found);
        }),
    });
    return Context.make(PwnedPasswords, service).pipe(
      Context.add(
        TestPwnedPasswords,
        TestPwnedPasswords.of({
          breach: (...passwords) =>
            Effect.sync(() => {
              for (const password of passwords) breached.add(password);
            }),
          setReachable: (next) =>
            Effect.sync(() => {
              reachable = next;
            }),
          asked: Effect.sync(() => [...asked]),
        }),
      ),
    );
  }),
);
