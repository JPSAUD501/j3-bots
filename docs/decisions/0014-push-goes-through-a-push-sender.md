# 0014: Push goes through a push sender, and Expo's service is the first

**Status:** Superseded by [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md)

## What it decided

A phone with the app closed was to be reached through a push service, since Apple's and Google's take notifications only from whoever holds credentials tied to the published app, which cannot ship with a self-hosted server. The server sent through one interface, `PushSender`, and Expo's push service was the first sender: the app registered an Expo push token, and the server posted each notification to Expo's API, which held the app's Apple and Google credentials and handed it on. The server kept a registration per device, a delivery per notification with its retries, receipts and deadlines, and sent with the delivery's id as the key that replaced a notification still shown. Expo, Apple and Google saw each push's token, title and body, and its data.

## Why it was dropped

A build turned push on only with an Expo project and, for Android, a Firebase project, which belong to whoever publishes the app. The project holds neither, by the owner's choice, so no build ever turned it on and no push was tried on a device. The owner then asked for notifications with no key, no backend and no third party of the project's in their path. On Android the app now keeps its own link to its server, which sends its notifications over it; iOS gets none while the app is closed. [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md) records the decision and its costs.
