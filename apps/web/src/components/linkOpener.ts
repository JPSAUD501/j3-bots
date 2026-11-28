// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, use } from "react";

/**
 * Where a link in a conversation opens, in place of a new window of the
 * system's browser: answers whether it opened it. Absent, as in a browser,
 * a link opens as any link does.
 */
export type LinkOpener = (href: string) => boolean;

export const LinkOpenerContext = createContext<LinkOpener | null>(null);

/** The opener for links in conversations, if the page has one. */
export const useLinkOpener = (): LinkOpener | null => use(LinkOpenerContext);
