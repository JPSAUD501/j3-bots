// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A text field: filled, with no outline of its own until it has focus, when it
 * takes the focus ring. A field the operator got wrong takes the `blocked`
 * border. Its label and its text or placeholder, both at the text contrast,
 * say it is a field. The caller sets its height or rows. Read-only text is
 * muted; a `<select>` always matches `:read-only`, so only text fields take it
 * from there, and a select says so with `aria-readonly`.
 */
export const textField =
  "w-full rounded-md border border-transparent bg-muted px-3 text-sm text-foreground placeholder:text-muted-foreground transition-[background-color,border-color] duration-(--duration-fast) ease-out hover:bg-muted-strong focus-visible:bg-muted focus-visible:outline-2 focus-visible:outline-accent [&:read-only:not(select)]:text-muted-foreground [&:read-only:not(select)]:hover:bg-muted aria-invalid:border-blocked";

/** A one-line field: the control height, and the touch target on a touch screen. */
export const lineField = `${textField} h-9 pointer-coarse:h-11`;

/** A `<select>` as a one-line field, its text at a field's inset, with room for `Select`'s chevron. */
export const selectField = `${lineField} cursor-pointer appearance-none pe-9 aria-readonly:cursor-default aria-readonly:text-muted-foreground aria-readonly:hover:bg-muted`;
