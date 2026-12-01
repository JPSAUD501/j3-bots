# 0144: The person's addresses are secrets, filled from a list under the field

**Status:** Accepted for 0.21.

## Context

The desktop app's browser is the person's daily browser ([decision 0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)). Since 0.17 it saves the person's logins in the operator's secrets and fills them when the person asks ([decision 0114](0114-the-persons-logins-are-secrets-saved-for-them.md)). A daily browser also fills addresses: it offers to save the one a form sent, and lists the saved ones under the field the person clicks into. Electron has no form autofill to turn on (**Read** in Electron's API documentation at v44: no autofill module, and Chromium's autofill component is not built into it).

Bots fill forms too, from secrets they may use, and never see the values ([decision 0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md)). Until now a bot could only type a login's values or a single value into one field at a time.

## Decision

**An address is a kind of secret, sealed like every other, for the person, for the bots allowed, or both. The desktop's browser offers to save one after the person sends a form with an address, and lists the person's saved ones under a field that takes part of one. The one picked is filled into that field's form by the app's main process. A bot fills one by its reference with `fill_form`, and is told how many fields took a value, never the values.**

- **One kind, its fields.** An address holds a name, an organization, street lines, a neighborhood, a city, a state or region, a postal code, a country (an ISO 3166-1 alpha-2 code, or none), a phone and an email. At least one is filled. It is sealed in one field of its record (`postalAddress`) and shared by every computer, as every secret is. An older client is never sent one: `secrets.list` lists addresses only to a client that asks with `withAddresses`, which a client sends once the roster snapshot says `addresses`.
- **For the person or for bots, as a login is.** `forYou` and `access` are apart: an address saved from a form or brought in from another browser is for the person and no bot, and one added in Settings asks which.
- **Save after a form is sent.** When the person sends a form holding an address in a shared tab whose page is `https:`, or `http:` on this computer, and the page moves on within 30 s, the strip above the page offers to save it. The address stays in the app's main process meanwhile, for five minutes at most, and leaves it only if the person chooses **Save**: the server takes it from the tab's host and keeps it. Before the strip shows, the server compares it with the saved addresses: one that a saved address already holds, every field the form filled being the same, is not offered. A tab a bot acted on since the person last typed, and a private tab, offer nothing.
- **Bring them in.** Settings → Browser's import brings the addresses another browser keeps for forms: Chromium's `Web Data` and Firefox's address stores, none of them encrypted. Each is saved for the person, once.
- **A list under the field.** When the person clicks into a field that takes part of an address, the app lists the person's saved addresses under it, each named by the person's name and the street's first line, as a browser's own autofill does. Arrows and Enter in the field, or a click, pick one; Escape closes it. The list is a view of the app's making over the tab, with no script, and holds no address: the server sends the lines that name them, through the window's page.
- **Fill the field's form.** The address picked is filled into the form of the focused field: each field that asks for part of an address and is empty takes its part, and the focused field takes its part whatever it holds. A field is read by its `autocomplete` token first, then by its name, id, label and placeholder in English, Portuguese and Spanish. A hidden or disabled field, a separate house number field, and a field of a card, a coupon or a search are left alone. The page is not submitted.
  - The server checks that the address is for the person, that the page is one it may be filled on, and takes the tab for the person as their own use of it does. The app's main process fills it in an isolated world of the page's top frame, which the page's script cannot see. The address never crosses the bridge to the window's page.
  - While a bot that the address does not allow was on the tab in the last 30 minutes, nothing is filled (`bots`): that bot could read the address back from the page's fields.
- **Bots fill by reference.** `fill_form` takes an address's reference (`secret:<name>`), fills the form of the field that has focus in the bot's tab by the same rules, and answers how many fields took a value. It refuses while another bot the address does not allow was on the tab in the last 30 minutes (`bots`), as the person's fill does. `list_secrets` lists an address by its reference and kind alone.

## What it costs

- **A rollback to 0.20 cannot read the secrets.** The secrets' file gets a kind for addresses, and an older release leaves the secrets alone until it is updated again, as with every change to that file.
- **A page sees what is filled into it**, as with any browser's autofill: its script can read each field. Nothing is filled until the person picks an address, or a bot asks with one it may use.
- **Fields are guessed.** A form whose fields say neither an `autocomplete` token nor a word the rules know takes nothing, and a field named in a way the rules misread may take the wrong part. A form with one field for the street and the house number gets the street's lines as the person saved them.
- **Only the top frame.** An address is not filled into a form inside a frame of the page, nor is its form noticed when it is sent.
- **Every paired device can read the person's addresses**, as it can every secret: a device token carries the operator's authority ([Security: the operator's secrets](../architecture/security.md#the-operators-secrets)).
- **Only the desktop's browser** saves and fills for the person. A viewer on the web or a phone does neither, and Settings → Secrets on the phone shows an address and edits only its name.

## What was rejected

- **An address as a login's sibling with fields of its own**, one sealed field each. Every new part would change the secrets' file, and a fill would open ten values instead of one.
- **Filling as a page loads, or as the person types**, without asking. A page could take a saved address by drawing a field nobody sees.
- **Drawing the list in the window's page.** Nothing of the window's page can lie over a tab, and the list would need the tab's keys sent across the bridge.
- **Telling a bot its address's values** so it types them itself. The values would be in the bot's context, the engine's session and the provider's logs.
