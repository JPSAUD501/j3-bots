# 0146: The person's cards are secrets, filled after they confirm, and only where Chrome would

**Status:** Accepted for 0.21.

## Context

[Decision 0144](0144-the-persons-addresses-are-secrets-filled-from-a-list-under-the-field.md) made the person's addresses secrets that the desktop's browser saves from a form, lists under a field and fills, and that a bot fills by reference. A daily browser does the same with payment cards. Cards differ from addresses in three ways:

- **They are worth more to a thief.** A browser asks before it fills one: Chrome can ask for the device's lock, such as Touch ID or Windows Hello.
- **They are often in frames of another site.** A payment provider's number field sits in its own frame inside the shop's page, and the name and expiry often sit in the shop's own form.
- **Other browsers encrypt them.** Chromium keeps a card's number under the same key as its cookies: AES-128-CBC with an IV of 16 spaces, a key from the salt `saltysalt`, and the `v10`/`v11` prefix (**Read** at Chromium `ba9626c1`, `components/autofill/core/browser/webdata/payments/payments_autofill_table.cc`, table `credit_cards`, and `components/os_crypt/async/common/encryptor.cc`, `EncryptString16`). Its security code, where it keeps one (`local_stored_cvc`), is apart. The cards of a Google account (`masked_credit_cards`) hold no number at all.

Chromium decides which frames of a page take a card in `AutofillDriverRouter::IsSafeToFill` (**Read** at `ba9626c1`, `components/autofill/core/browser/foundations/autofill_driver_router.cc`). A field takes it:

- when its frame is of the origin the person asked from;
- when its frame is of the top page's origin, its frame's `autofill` policy is on, and it takes only the name, the expiry or the card's type;
- when the person asked from the top page's origin and its frame's `autofill` policy is on.

That policy is on in every frame of the top page's origin (`ContentAutofillDriver::IsPolicyControlledFeatureAutofillEnabled`). Elsewhere it is on only where the frame's document allows the `autofill` feature. Blink knows that feature only when the embedder turns it on, and Chrome does so behind `kAutofillPolicyControlledFeatureAutofill`, which is disabled by default (**Read**, `chrome/renderer/chrome_content_renderer_client.cc` and `components/autofill/core/common/autofill_features.cc`). Electron does not turn it on: no frame's `document.featurePolicy` lists `autofill` (**Verified** in the app on Electron 44).

## Decision

**A card is a kind of secret, sealed like every other, holding a number, the name on it and its expiry, and never its security code. The desktop's browser offers to save one after the person pays with it, lists the person's cards under a card field of any frame, and fills the one picked only after the person confirms it, into the frames Chrome would fill. A bot fills one by its reference with `fill_form`, in its tab's top frame.**

- **One kind, its fields.** A card holds its number (12 to 19 digits that pass the Luhn check), the name on it, and its expiry month and year, either both or neither. It is sealed in one field of its record (`card`) and shared by every computer. `secrets.list` lists cards only to a client that asks with `withCards`, which a client sends once the roster snapshot says `cards`; an older client never gets one. A card is named everywhere by the line that names it ("Visa •••• 1111, 04/29"): its network, its last four digits and its expiry. Showing the whole number in Settings is a recorded reveal (`secrets.revealCard`). `list_secrets` lists a card by its reference and kind alone.
- **No security code, ever.** No form, import or bot call reads, keeps or fills one. The person types it on each payment.
- **For the person or for bots, as an address is.** A card saved from a form or brought in from another browser is for the person and no bot. One added in Settings asks which.
- **Save after a payment.** When the person sends a form in the top frame holding a card number, the strip offers to save it, by the rules of an address: a shared tab, a secure page, the page moving on within 30 s, and the card kept in the main process for five minutes at most until the person chooses **Save**. A form that held both an address and a card offers the address first and then the card, so a window page from a server without cards, which shows no card's offer, never waits on one.
- **Bring them in.** Settings → Browser's import reads a Chromium profile's cards on Linux and macOS, under the same key as its sign-ins and with the same ask: the macOS keychain, or a Linux secret service. The security code and the Google account's cards are not read. Cards stay where they are in Chrome, Edge and Brave on Windows, where the key is the browser's alone, and in Firefox, whose cards are not read.
- **A list under any card field.** A field that takes part of a card, in the top frame or in a frame of another site shown in the tab, lists the person's cards under it, as an address field does.
- **Confirm, then check, then fill.** Before a card the person picked is filled, the app asks on this computer: Touch ID on a Mac that has it, otherwise a question over the browser's window, **Fill** or **Cancel**, with **Cancel** the default. A **Cancel** fills nothing and says nothing. The question is a call of its own from the server to the app (`tab.confirmCard`), and the person may answer it as late as they like, so the server checks the page, the card and the bots on the tab again after the yes, takes the tab for the person, and only then has the app fill. The yes holds for the field the person clicked into and for one fill, while its frame shows the origin it had at the click.
- **Only where Chrome would.** The frame the person asked from takes the whole card into the focused field's form. Each other frame shown, of a secure origin, takes what `IsSafeToFill` gives it (`cardShareOf`):
  - the whole card in a frame of the origin the person asked from;
  - the whole card in any frame whose `autofill` policy is on, when the person asked from the top page's origin;
  - the name and expiry alone in a frame of the top page's origin.

  So, as in Chrome today, a click in the shop's own field fills the shop's fields and no payment provider's frame, whatever its `allow` attribute says. A click in the provider's number field fills every frame of the provider and the shop's name and expiry.
- **The same refusals as an address.** The server fills only a card for the person, on a page a secret is filled on. Nothing is filled while a bot the card does not allow was on the tab in the last 30 minutes (`bots`).
- **Bots fill by reference.** `fill_form` takes a card's reference as it takes an address's, by the same rules, in the top frame of the bot's tab. The person allowed that bot the card, so its fill asks no one.

## What it costs

- **A rollback to 0.20 cannot read the secrets**, as with addresses: the secrets' file gets a kind for cards (migration `0005_cards`).
- **A page sees what is filled into it.** Its script can read the number from its fields, as with any browser's autofill. Nothing is filled until the person picks a card and confirms, or a bot asks with one it may use.
- **No Windows Hello.** Electron offers Touch ID on macOS (`systemPreferences.promptTouchID`) and nothing for Windows Hello, in 44 or on its main branch (**Read**, Electron's `docs/api/system-preferences.md`). Windows and Linux ask with the app's own question, which proves only that someone is at the computer. Windows Hello would need a native module calling Windows' `UserConsentVerifier`.
- **A Mac's keychain may ask twice** on an import: once for the sign-ins and once for the cards, both under the same browser key.
- **A bot fills the top frame only.** A card whose number is in a provider's frame cannot be filled by a bot. The person can fill it from that frame's field.
- **Fields are guessed** by `autocomplete` tokens first, then by words in English, Portuguese and Spanish, as for addresses.
- **Only the desktop's browser** saves and fills for the person. Settings → Secrets on the phone shows a card and edits only its name.

## What was rejected

- **Keeping the security code**, as some password managers do. A card without its code is worth less to whoever reads the secrets.
- **Turning Blink's `autofill` feature on** so an `allow="autofill"` frame takes the card from the shop's field. Chrome leaves it off by default, and J3 Bots' browser fills what Chrome fills, no more.
- **Filling every frame of the tab**, or only the frame the person asked from. The first gives a card to an advertiser's frame; the second leaves the shop's name and expiry empty when the person asks from the provider's field.
- **One call from the server that asks and fills.** The server's checks of the page and the bots on the tab would run before an answer that may come minutes later, after the person's hold on the tab had lapsed and a bot had come onto it.
- **Asking the person before a bot's fill.** The person's yes is the card's access list, as with every secret a bot uses; a question on each fill would come while nobody is at the computer.
