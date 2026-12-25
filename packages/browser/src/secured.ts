// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  isAddressLiteral,
  isLoopbackAddress,
  isPrivateNetworkAddress,
  isPublicAddress,
} from "@j3-bots/connectors/address";
import { parse } from "tldts";

/**
 * The `https:` address to try before the plain `http:` one at `url`, at the
 * same port where it names one; `null` where there is none to try, as Chrome
 * tries none: any other scheme, this computer, an address of a private
 * network, and a name only such a network has, one word (`router`) or one
 * under no suffix of the public list (`printer.lan`, `nas.local`).
 */
export const securedAddress = (url: string): string | null => {
  const parsed = URL.parse(url);
  if (parsed === null || parsed.protocol !== "http:") return null;
  const { hostname } = parsed;
  if (isAddressLiteral(hostname)) {
    if (!isPublicAddress(hostname)) return null;
  } else {
    const { publicSuffix, isIcann, isPrivate } = parse(hostname, { allowPrivateDomains: true });
    if (publicSuffix === null || (isIcann !== true && isPrivate !== true)) return null;
  }
  parsed.protocol = "https:";
  return parsed.href;
};

/**
 * Whether a name that leads to `addresses` is this computer's or a private
 * network's, whatever it looks like: a home router answers to a name such as
 * `fritz.box`, and only over plain `http:`.
 */
export const inPrivateNetwork = (addresses: ReadonlyArray<string>): boolean =>
  addresses.some((address) => isPrivateNetworkAddress(address) || isLoopbackAddress(address));
