// SPDX-License-Identifier: AGPL-3.0-or-later
import { createFileRoute } from "@tanstack/react-router";
import { AndroidSetupPage } from "../components/AndroidSetupPage";

/**
 * The page a phone opens to set up the Android app: from the QR code
 * Settings → Devices shows, or from the app's link where the app is not
 * installed. Its code came as the fragment, which `main.tsx` took.
 */
export const Route = createFileRoute("/setup/android")({
  component: AndroidSetupPage,
});
