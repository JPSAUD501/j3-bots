# 0114: The person's logins are secrets, saved for them

**Status:** Accepted for 0.17.

## Context

The desktop app's browser is the person's daily browser as well as the bots' ([decision 0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)). A daily browser keeps the person's passwords: it offers to save one after a sign-in, and fills it the next time. Electron has no password manager or form autofill to turn on (**Assumed**: none is in Electron 44's API).

J3 Bots already keeps logins: the operator's secrets, sealed on the server, which the server types into a bot's tab without the bot ever holding the value ([decision 0037](0037-the-server-types-a-saved-login-into-the-bots-tab.md), [decision 0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md)). Each secret says which bots may use it. Nothing says whether the person may.

The desktop's windows draw the browser with the app's own page, which holds the bridge to the main process and talks to the server with the device's token. A tab's page has no bridge at all ([Security: the desktop's browser](../architecture/security.md#the-desktops-browser)).

## Decision

**The person's logins are secrets, in the same store as the bots', with a use of their own: "for you". The desktop's browser offers to save one after the person signs in, and fills one when the person asks, typed by the host. The password never reaches the window's page.**

- **One store, two uses.** A login says whether it is for the person (`forYou`), beside which bots may use it (`access`). The two are apart: a login saved for the person allows no bot until the person allows one, and a bot's login is for the person only once they turn it on. Every other kind of secret is never for the person.
- **Save after a sign-in.** When the person sends a form with a password filled in, in a shared tab whose page is `https:`, or `http:` on this computer (`localhost` and names under it, `127.0.0.0/8`, `[::1]`, as Chromium counts it), the app offers to save it, in a strip between the toolbar and the page (the page moves down for it). A tab a bot acted on since the person last typed, and a private tab, offers nothing.
  - The user name and the password stay in the desktop app's main process meanwhile, for five minutes at most, and leave it only if the person chooses **Save**.
  - Then the window's page asks the server to save the offer (`secrets.saveFromTab`), the server takes the values from the tab's host (`logins.take`), and saves them under the page's exact origin. The window's page names the offer and never holds the password.
  - A login for that origin with the same user name gets the new password, and becomes for the person; one with the same password changes nothing but that.
  - Before the strip shows, the server compares the offer with the saved logins (`secrets.matchOffer`, reading the values from the host with `logins.read` and keeping nothing): a login saved already is not offered, and a changed password is offered as an update. If it cannot compare, the strip offers to save.
- **Imported logins are the person's.** A login brought in from another browser's file is saved for the person, with no bot allowed, and an update of one keeps it for the person.
- **Fill from the key, or from the list under the field.** A key in the address bar lists the logins for the person on the tab's exact origin, by their user names, and so does a list under the sign-in field the person clicks into, as Chrome's autofill opens one (the list of [decision 0144](0144-the-persons-addresses-are-secrets-filled-from-a-list-under-the-field.md)): the fields a login fills, in the top frame, and none on a page that asks for a new password. Both read the user names from the server for the tab's committed page (`secrets.accountsForTab`), which opens no password. Choosing one, the window's page asks the server to fill it (`secrets.fillTab`). The server checks that the login is for the person and that the tab's committed origin is one of the login's, takes the tab for the person as their own use of it does, and has the host put the values into the page's sign-in fields (`tab.fillLogin`). The page is not submitted: the person does that.
  - The host finds the fields in the page's top frame, in an isolated world the page's script cannot see: the first password field shown, and the user name field before it, or a page's only user name field when it asks for the name first. It puts each value in through the document's own editing, as a browser's autofill does, not as keys, and then gives the page the keys, so the person goes on typing in the filled field.
  - The value goes from the server to the app's main process and on into the page. It never crosses the bridge to the window's page.
- **A strong password for a new one.** Under a field whose `autocomplete` asks for a new password, in the top frame of a shared tab whose page a login can be saved for, the same list offers **Use a strong password**. Picked, the app's main process makes one (16 characters, or as many as the field takes, with a lowercase and an uppercase letter, a digit and a symbol, none easily mistaken for another; `passwordGenerator.ts`) and puts it into that field and the form's other new password fields shown, as a sign-up's repeat, the page still at the address it was picked on. It is kept nowhere: once the person sends the form, the offer to save it comes as for any sign-in, and Save keeps it in Secrets for them. The window's page never holds it.
- **Every site alike.** A site's sign-in page is filled for the person as any other is.
- **Bots.** A login for the person is a secret like any other. Fills by a bot keep their rules ([decision 0037](0037-the-server-types-a-saved-login-into-the-bots-tab.md)) and use only the logins whose `access` allows that bot, so a login for the person is never a bot's unless the person also allows it.

## What it costs

- **A suggested password is saved only when the person saves it.** Chrome keeps a password it suggested at once; here the person saves it from the offer after sending the form, so a sign-up they leave without saving keeps the password only in the site. A page that asks for a new password without saying so in `autocomplete` gets no suggestion.

- **A rollback to 0.16 cannot read the secrets.** The secrets' file gets a column for the person's use, and a release older than its file leaves the secrets alone until it is updated again. Bots' logins and connectors' secrets wait meanwhile.
- **A page sees what is filled into it**, as with any browser's autofill: its script can read the field. The origin must be the login's exactly, and nothing is filled until the person picks a login.
- **What counts as a sign-in is a guess.** A form sent with a password in it, or a press of Enter or a click while one is filled in, followed by the page moving on to one that asks for no password. A sign-in that neither navigates nor changes the address is not offered, and neither is one whose next page asks for a password again, as a failed one does.
- **Every paired device can read the person's logins**, as it can every secret: a device token carries the operator's authority ([Security: the operator's secrets](../architecture/security.md#the-operators-secrets)).
- **Only the desktop's browser** saves and fills for the person. A viewer on the web or a phone does neither.

## What was rejected

- **A store on the desktop**, in the system's keyring. The person's and the bots' logins would be apart, so allowing a bot one would mean copying it, and the person's other computers would not have them.
- **Sending the values to the server as the form is sent**, before the person chooses. A login the person did not want kept would still leave the computer.
- **Filling from the window's page.** That page holds the bridge and the device's token; the password would be in its memory and in its traffic over the bridge.
- **Filling as a page loads, without asking.** A page could take a saved login by asking for it silently. The person picks one each time.
- **Pressing Enter after a fill**, as a bot's fill does. The person sees the form and sends it themselves.
