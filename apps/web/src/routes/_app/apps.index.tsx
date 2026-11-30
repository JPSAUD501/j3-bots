// SPDX-License-Identifier: AGPL-3.0-or-later
import { createFileRoute } from "@tanstack/react-router";

/** Every bot app, by the bot that made each. The shell in the layout renders it. */
export const Route = createFileRoute("/_app/apps/")({});
