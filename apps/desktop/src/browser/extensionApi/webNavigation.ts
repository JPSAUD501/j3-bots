// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { type WebContents, type WebFrameMain, webFrameMain } from "electron";
import { framesOf } from "../frames.ts";
import { asksToLeave } from "../pageDialogs.ts";
import type { Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.webNavigation` over the shared tabs' pages (decision 0178), as
// Chrome documents it (https://developer.chrome.com/docs/extensions/reference/api/webNavigation):
// each frame's navigation as it starts, commits, has its document ready,
// completes or fails, and the changes of address a page makes in place. A
// frame's id is 0 for a tab's page, else Chromium's own for the frame.

const frameIdOf = (frame: WebFrameMain) => (frame.parent === null ? 0 : frame.frameTreeNodeId);
const parentIdOf = (frame: WebFrameMain) => (frame.parent === null ? -1 : frameIdOf(frame.parent));
const frameDetails = (frame: WebFrameMain) => ({
  frameId: frameIdOf(frame),
  parentFrameId: parentIdOf(frame),
  frameType: frame.parent === null ? "outermost_frame" : "sub_frame",
  documentLifecycle: "active",
  processId: frame.processId,
});

export interface WebNavigationApi {
  /** The extensions hear of `contents`'s navigations from now on: a shared tab's page. */
  readonly observe: (contents: WebContents) => void;
}

export const makeWebNavigationApi = (options: {
  readonly router: Router;
  readonly tabs: TabsApi;
  readonly now: () => number;
}): WebNavigationApi => {
  const { router, tabs } = options;
  const observed = new WeakSet<WebContents>();
  const emit = (name: string, contents: WebContents, frame: WebFrameMain, more: object) => {
    if (contents.isDestroyed() || tabs.byId(contents.id) === undefined) return;
    const details = {
      tabId: contents.id,
      ...frameDetails(frame),
      url: frame.url,
      timeStamp: options.now(),
      ...more,
    };
    router.emit(`webNavigation.${name}`, () => [details]);
  };

  const framesIn = (id: number) => {
    const tab = tabs.byId(id);
    return tab === undefined || tab.page._tag === "asleep" || tab.page.contents.isDestroyed()
      ? null
      : framesOf(tab.page.contents);
  };
  router.handle("webNavigation.getFrame", {
    args: Schema.Tuple([
      Schema.Struct({
        tabId: Schema.optional(Schema.Int),
        frameId: Schema.optional(Schema.Int),
        processId: Schema.optional(Schema.Int),
        documentId: Schema.optional(Schema.String),
      }),
    ]),
    permission: "webNavigation",
    run: (_caller, [asked]) => {
      const frame = framesIn(asked.tabId ?? -1)?.find((each) => frameIdOf(each) === asked.frameId);
      return frame === undefined
        ? null
        : { url: frame.url, errorOccurred: false, ...frameDetails(frame) };
    },
  });
  router.handle("webNavigation.getAllFrames", {
    args: Schema.Tuple([Schema.Struct({ tabId: Schema.Int })]),
    permission: "webNavigation",
    run: (_caller, [asked]) =>
      framesIn(asked.tabId)?.map((frame) => ({
        url: frame.url,
        errorOccurred: false,
        ...frameDetails(frame),
      })) ?? null,
  });

  return {
    observe: (contents) => {
      if (observed.has(contents)) return;
      observed.add(contents);
      contents.on("did-start-navigation", (details) => {
        if (details.isSameDocument || details.frame === null || asksToLeave(details.url)) return;
        emit("onBeforeNavigate", contents, details.frame, { url: details.url });
      });
      contents.on(
        "did-frame-navigate",
        (_event, url, _code, _status, _main, processId, routingId) => {
          const frame = webFrameMain.fromId(processId, routingId);
          if (frame !== undefined)
            emit("onCommitted", contents, frame, {
              url,
              transitionType: "link",
              transitionQualifiers: [],
            });
        },
      );
      contents.on("did-navigate-in-page", (_event, url, _main, processId, routingId) => {
        const frame = webFrameMain.fromId(processId, routingId);
        if (frame === undefined) return;
        // A change of the address's fragment alone is Chrome's own event; any other, the history's.
        const before = URL.parse(frame.url);
        const after = URL.parse(url);
        const fragment =
          before !== null &&
          after !== null &&
          before.href.split("#")[0] === after.href.split("#")[0];
        emit(fragment ? "onReferenceFragmentUpdated" : "onHistoryStateUpdated", contents, frame, {
          url,
          transitionType: "link",
          transitionQualifiers: [],
        });
      });
      contents.on("frame-created", (_event, { frame }) => {
        frame?.on("dom-ready", () => emit("onDOMContentLoaded", contents, frame, {}));
      });
      contents.on("dom-ready", () => emit("onDOMContentLoaded", contents, contents.mainFrame, {}));
      contents.on("did-frame-finish-load", (_event, _main, processId, routingId) => {
        const frame = webFrameMain.fromId(processId, routingId);
        if (frame !== undefined) emit("onCompleted", contents, frame, {});
      });
      contents.on(
        "did-fail-load",
        (
          _event,
          code,
          description,
          url,
          _main,
          processId: number | undefined,
          routingId: number | undefined,
        ) => {
          // Electron 44 leaves the frame out, against its typings, of a navigation that never
          // started: the page objected to being left, or the address could not be loaded.
          // Extensions heard nothing of it, so its failure is not theirs to hear.
          if (processId === undefined || routingId === undefined || asksToLeave(url)) return;
          // Chromium's "aborted" is a navigation another took the place of: Chrome tells it too.
          const frame = webFrameMain.fromId(processId, routingId);
          if (frame !== undefined && code !== 0)
            emit("onErrorOccurred", contents, frame, { url, error: `net::${description}` });
        },
      );
    },
  };
};
