# Use J3 Bots on your phone

On Android there is an app. On an iPhone, use J3 Bots in the browser.

First make sure the phone can [reach your bots](./remote-access.md): on the same network, or
anywhere through Tailscale.

## Android

1. In J3 Bots on your computer, open **Settings → Devices → Apps**. Beside **Android app**, press
   **Set up** and scan the code.
2. Install the app from the page that opens. Android asks you to allow installing it from your
   browser.
3. Go back to that page and connect the app to your bots.

If the app is already there, scan the code from `j3-bots pair`, or from **Settings → Devices → Pair
another device**.

### Get notifications on time

Turn on **Settings → This phone → Stay connected**. The phone then keeps a quiet connection to your
own server, shown as an ongoing notification. No one else's service is involved.

Android may cut that connection to save battery. On the same page, press **Remove the restriction**.
Samsung, Xiaomi and Motorola phones need one more step, which the page names.

### Let bots use the phone

Under **What bots can use** on the same page, allow what you want: calendar, contacts, photos,
location or clipboard. **What you allow, every bot can use**, while the phone stays connected.
Changes, such as a new event, ask you first as each bot's permission mode says. Bots can put text on
the clipboard, but cannot read it.

### Send things to a bot

- In any app, choose **Share**, then J3 Bots or one of your bots.
- Add the J3 Bots widget to your home screen to see how a bot or a routine is doing.

## iPhone and iPad

Open the address of your server in Safari and pair. For notifications, use an
[`https` address](./remote-access.md) and add J3 Bots to the Home Screen.

Widgets, sharing to a bot and letting bots use the phone are on Android only.

## Lost your phone?

On another device, open **Settings → Devices** and press **Sign out** beside the phone. It loses
access at once.
