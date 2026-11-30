// SPDX-License-Identifier: AGPL-3.0-or-later
import { extensionWords } from "@j3-bots/client-runtime/wording";
import { useI18n } from "../../../app/context";

/** What an extension can reach, in the person's words (`extensionWords`). */
export const useExtensionWords = () => extensionWords(useI18n());
