// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WhatsNewRelease } from "./types.ts";

// What 0.17.1 lets people do. docs/operations/releasing.md says how an entry
// is written.

export const v0_17_1: WhatsNewRelease = {
  version: "0.17.1",
  entries: [
    {
      title: {
        en: "Your bots answer again",
        "pt-BR": "Seus bots voltam a responder",
      },
      body: {
        en: "Bots running on Claude Code worked on what you asked but their replies never reached you. They answer as usual again.",
        "pt-BR":
          "Os bots que rodam no Claude Code trabalhavam no que você pedia, mas as respostas nunca chegavam a você. Eles voltam a responder como sempre.",
      },
    },
  ],
};
