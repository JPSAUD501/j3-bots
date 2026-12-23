// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLayoutEffect } from "react";

/** Makes the page see-through around what it draws (`html[data-screen]` in index.css). */
export function useSeeThroughPage(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["screen"] = "";
    return () => {
      delete root.dataset["screen"];
    };
  }, []);
}
