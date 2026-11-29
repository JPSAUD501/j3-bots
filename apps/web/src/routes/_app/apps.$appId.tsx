// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotAppId } from "@j3-bots/contracts";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

const decodeApp = Schema.decodeUnknownSync(BotAppId);

/** Its versions, open over it. */
const Search = Schema.Struct({ versions: Schema.optionalKey(Schema.Boolean) });

/** One bot app on its own screen. The shell in the layout renders it. */
export const Route = createFileRoute("/_app/apps/$appId")({
  params: {
    parse: (raw) => ({ appId: decodeApp(raw.appId) }),
    stringify: ({ appId }) => ({ appId }),
  },
  validateSearch: Schema.toStandardSchemaV1(Search),
});
