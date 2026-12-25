# Connectors

A connector lets your bots use a service of yours, such as your notes, your tracker or your
calendar. You sign in once. The server keeps the sign-in, and the bots never hold it.

## Add one

Ask a bot: "connect my notes". It finds the service and adds it. There is no button for this. Then,
if the service needs something from you, a card in the conversation says so:

- **A sign-in.** Press it and sign in at the service. In a browser that reached J3 Bots over plain
  `http`, you end on a page that does not load. Copy that page's address and paste it where J3 Bots
  asks.
- **A key.** Save it on the card, never in the conversation.
- **A yes**, for a service on your own network. Check the address on the card.
- **An app of your own**, for [Google](#google) and [Slack](#slack).

The last two close after a day, or when the server restarts. Ask the bot again.

**Every bot can use a new connector**, those you add later included. To narrow it, open it in
**Settings → Connectors and skills** and choose under **Bots that can use it**.

A bot is told to send, post, delete or share through a connector only when you asked for exactly
that. In the **Supervised** permission mode, every use asks you first.

Some connectors are a program that runs on your server, as the user J3 Bots runs as, with everything
that user can reach. Ask for one only when you trust where it comes from.

## When one stops working

Open it in **Settings → Connectors and skills**. Its page says what is wrong.

| It says | What to do |
| --- | --- |
| Needs sign-in | Sign in again. Some services end a sign-in after a set time. |
| Can't reach | Check the service. J3 Bots tries again on its own. |
| Needs a secret | Save the secret it names, or let the bots that use the connector use it. |
| Not running | Its program is missing or stopped, and the page says which. |
| Secrets unavailable | The server cannot read your [secrets](./backup-and-moving.md#if-you-lost-the-key-to-your-secrets). |

**Disconnect** signs J3 Bots out and takes the tools from the bots at once. Your account at the
service stays as it is.

## Your T3 Code

If you write code with T3 Code, your bots can start threads there and tell you when one needs you.
It needs T3 Code 0.1.12 or later. Open **Settings → Connectors and skills → T3 Code** on the bots'
computer and press **Connect**. For a T3 Code on another machine, choose **It's on another
computer** and paste the address T3 Code shows under its **Settings → Sharing & access**.

You decide in T3 Code how much J3 Bots may do. The approval lasts 30 days. Then the page offers
**Reconnect**.

## Google

> **Untested.** These steps come from Google's documentation. Nobody has finished a sign-in with
> them yet.

Google does not let J3 Bots register itself, so you make an app of your own in Google Cloud. One app
serves all your Google connectors.

Which kind to make depends on how you sign in:

| You sign in from | Client type | Redirect address |
| --- | --- | --- |
| A browser or the Android app, with your server at an `https` address | Web application | `https://<your server>/oauth/callback/accounts.google.com` |
| The desktop app, or any device without `https` | Desktop app | None to register |

1. In the Google Cloud console, pick or create a project and enable the API of the service you want.
2. Set up the consent screen: **Internal** if your account belongs to a Google Workspace
   organization, otherwise **External**, with yourself as a test user. Add the scopes the service
   needs.
3. Create an OAuth client ID of the type above. For a web application, add the address under
   **Authorized redirect URIs**.
4. Ask a bot to connect the service, such as "connect my Gmail". Its card shows the address to
   register for the way you are signing in. Put the client ID and the secret there and press
   **Allow**. The bot never sees them.

Google ends the sign-in of an External app left in **Testing** after seven days. Publish the app, or
use an Internal one, to avoid that. If you mistyped the client ID or the secret, ask the bot to
remove the connector and add it again.

## Slack

> **Untested.** These steps come from Slack's documentation. Nobody has finished a sign-in with them
> yet.

Slack also needs an app of your own, and takes only a redirect address that matches exactly. So sign
in from a browser, with your server at an `https` address. The desktop app will not do here: its
address changes each time.

1. On Slack's app management page, create an app from scratch in your workspace.
2. Under **OAuth & Permissions**, add `https://<your server>/oauth/callback/slack.com` as the
   redirect URL, and the user token scopes the service needs.
3. Turn on the app's Model Context Protocol access. Slack allows it only for internal apps and those
   in its directory.
4. Copy the client ID and the client secret from **Basic Information**.
5. Ask a bot to connect Slack. Check that the address on its card is the one you registered, put
   both values there and press **Allow**.

If Slack's page refuses the address, fix it on the app, save, and sign in again.
