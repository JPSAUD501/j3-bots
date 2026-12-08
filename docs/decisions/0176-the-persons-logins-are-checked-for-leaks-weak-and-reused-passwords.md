# 0176: The person's logins are checked for leaked, weak and reused passwords, as Chrome's Password Checkup does

**Status:** Accepted for 0.26. Builds on [0114](0114-the-persons-logins-are-secrets-saved-for-them.md), whose logins it checks, and on [0046](0046-secrets-the-operator-types-a-bot-uses-a-reference.md), whose sealing it keeps.

## Context

Chrome's Password Checkup lists the saved passwords that were found in a data breach (compromised), that are used on more than one site (reused) and that are easy to guess (weak), each leading to the place to change it. When the person signs in with a password found in a breach, Chrome warns at once, with a dialog that says to change it on that site. Chrome asks Google's own breach service, sending a prefix of a hash of the user name and password (**Assumed** from Google's published description of Password Checkup; its service is not open to other apps).

The logins J3 Bots saves for the person are sealed on the server, and the window's page never holds a password (0114). Whatever checks them runs on the server.

Have I Been Pwned's Pwned Passwords is a free breach corpus with a range API that needs no key and has no rate limit (**Read** in haveibeenpwned.com/API/v3, December 2026): a client sends the first 5 hex characters of a password's SHA-1, gets back every suffix of a breached password under that prefix with how often it was seen, and compares its own suffix locally. With `Add-Padding: true` the answer is padded with suffixes counted 0, so its size does not tell which prefix was asked. It checks the password alone, not the user name with it, as Google's service does.

Chrome calls a password weak when zxcvbn scores it 2 or less out of 4, scoring at most its first 40 characters (**Read** in Chromium's `components/password_manager/core/browser/ui/weak_check_utility.cc` at main, December 2026: `kLowSeverityScore = 2`, `kZxcvbnLengthCap = 40`). zxcvbn-ts is a maintained, MIT-licensed TypeScript port of zxcvbn with the same scoring.

## Decision

**The server checks the person's saved logins for passwords found in a breach, through Pwned Passwords' range API, and for weak and reused passwords on its own. Settings lists what it finds as Chrome's Password Checkup does, and the desktop's browser warns right after a sign-in with a breached password.** The roster snapshot says the server does (`passwordCheckup`).

- **Leaked.** For each login, the server takes the password's SHA-1 and sends only its first 5 hex characters to `https://api.pwnedpasswords.com/range/<prefix>`, with `Add-Padding: true` and a User-Agent that names the app and its version and nothing else. It compares the suffix itself, so neither the password nor its full hash leaves the server. A request that fails, times out after 10 seconds or answers something that does not decode leaves the login "not checked", never safe.
- **Weak.** zxcvbn-ts, with its common and English dictionaries, scores the first 40 characters; 2 or less is weak, as in Chrome. It runs on the server, loaded the first time it is needed.
- **Reused.** The same password on logins that share no site, a site being the registrable domain (`accounts.example.com` and `example.com` are one site); the same password for two logins of one site is not reuse.
- **What is kept.** Only the leak result: per login, whether its password was found and when it was checked, tied to the seal its password was saved under, so a changed password reads as not checked until it is checked again. No hash is kept. Weak and reused are worked out from the logins each time the checkup is read.
- **When it runs.** When the person opens Password Checkup and some login has not been checked, and on **Check again**; and on its own for a login saved or whose password changed. Nothing runs on a timer.
- **At a sign-in.** When the person signs in in a shared tab, the server checks the password the app noticed, from the app, as it compares it with the saved logins, whether or not it gets saved. One found in a breach shows Chrome's warning over the browser's window, once for that sign-in: **Change your password**, with **Change password**, which opens the site's address for changing one (`/.well-known/change-password`) in a new tab, and **Close**. A result for a saved login with that password is recorded.
- **A switch for the leak check.** Settings → Secrets → Password Checkup ends with Chrome's **Warn you if passwords are exposed in a data breach**, on by default, as in Chrome (`Settings.passwordLeakDetection`, migration 0101). The server honors it for every check: off, no prefix goes to Pwned Passwords, from the checkup, a save or a sign-in, and no login shows a leak result, the ones found before included, until it is on again. Weak and reused stay, as they never leave the server. Chrome's switch governs its warning after a sign-in, and its checkup asks only when the person presses Check passwords (**Assumed** from Chrome's settings and checkup pages); here it covers the checkup and a save too, so one switch keeps every password's prefix on the server.
- **All the person's logins, and no bot's view.** The checkup lists every login of the operator's, as Settings does. A bot gets nothing of it: no tool, entry or result names a login's checkup, and a login's bots are unchanged by it.

## Costs

- **A third party learns a prefix.** Pwned Passwords sees the server's address and, for each login checked, 5 hex characters of its password's SHA-1: one of 1,048,576 prefixes, each shared by hundreds of breached passwords. It is not told the user name or the site.
- **A sign-in that filled a saved login unchanged is not checked as it happens.** The app offers nothing for it, so there is nothing to check from; Password Checkup covers it.
- **A rollback leaves the secrets alone.** The leak results are a new table in the secrets' own file (secrets migration 0006): a release from before it finds the file `newer` and does not open it, as for every secrets migration.
- **An export carries no results.** Logins sealed again on another server are not checked until the checkup opens there.
- **A bigger server.** zxcvbn-ts and its dictionaries add about 2 MB, loaded only when a password is first scored.

## Rejected

- **Google's breach service.** Chrome's own is not open to other apps.
- **Sending the whole hash, or checking from the client.** Either would let a password or its full hash leave the server, or reach a page that must never hold one.
- **Keeping each password's hash to check weak and reused faster.** A kept hash of a password is one more thing to protect; opening the logins when the checkup is read costs little.
- **A length-and-character-classes rule for weak.** It calls `Password1!` strong; zxcvbn scores what attackers guess first, as Chrome does.
- **A check on a timer.** Chrome checks in the background, but a server that reaches out on its own, unasked, is harder to reason about; a login is checked when it is saved, changed or looked at.
