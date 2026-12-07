// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, use } from "react";

/**
 * How the controls under it move: on the app's springs, or as the browser's
 * chrome does, plain and quick (decision 0172). The J3 Browser's windows and
 * the live view of a browser set `browser`, so the menus and buttons they draw
 * from the shared components move as the rest of the browser does.
 */
export type MotionProfile = "app" | "browser";

export const MotionProfileContext = createContext<MotionProfile>("app");

export const useMotionProfile = (): MotionProfile => use(MotionProfileContext);
