// SPDX-License-Identifier: AGPL-3.0-or-later

/** A touch screen, where a focused text field would raise the keyboard over what is shown. */
export const coarsePointer = () => window.matchMedia("(pointer: coarse)").matches;
