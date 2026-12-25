// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the development server reads the release notes' media from the repository's folder.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import {
  CONNECTOR_APP_FRAME_PATH,
  CONNECTOR_APP_FRAME_POLICY,
  MINI_APP_FRAME_PATH,
  MINI_APP_FRAME_POLICY,
  MINI_APP_PAGE,
  MINI_APP_PAGE_POLICY,
  MINI_APP_VISUAL_FRAME_PATH,
  MINI_APP_VISUAL_FRAME_POLICY,
  VISUAL_FRAME_PATH,
  VISUAL_FRAME_POLICY,
} from "@j3-bots/contracts";
import { defineConfig, loadEnv, type Plugin } from "vite-plus";
import { bundleInputs } from "../../scripts/bundle-inputs.ts";
import serverPackage from "../server/package.json" with { type: "json" };
import { precompress } from "./build/precompress.ts";
import { preloadFirstLoad } from "./build/preload.ts";
import { windowMessages } from "./i18n/plugin.ts";
import { pwa } from "./pwa/plugin.ts";

/** The policy the J3 Bots server sends with the page at `path`, framing aside. */
const policyOf = (path: string) => {
  switch (path) {
    case VISUAL_FRAME_PATH:
      return VISUAL_FRAME_POLICY;
    case CONNECTOR_APP_FRAME_PATH:
      return CONNECTOR_APP_FRAME_POLICY;
    case MINI_APP_PAGE:
      return MINI_APP_PAGE_POLICY;
    case MINI_APP_FRAME_PATH:
      return MINI_APP_FRAME_POLICY;
    case MINI_APP_VISUAL_FRAME_PATH:
      return MINI_APP_VISUAL_FRAME_POLICY;
    default:
      return "frame-src 'self'";
  }
};

/**
 * The development server frames a bot's visual, a connector's app and a
 * Telegram Mini App as the J3 Bots server does
 * (apps/server/src/web/WebClient.ts): each one's page under its own policy,
 * the Mini App's frames from a connector app's page and a visual's, and every other page
 * allowed to frame only its own origin. So a visual or an app that reaches
 * past its policy fails here as it would in production.
 */
const visualFrame = (): Plugin => ({
  name: "j3-visual-frame",
  configureServer: (server) => {
    server.middlewares.use((request, response, next) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      response.setHeader("content-security-policy", policyOf(url.pathname));
      if (url.pathname === MINI_APP_FRAME_PATH)
        request.url = `${CONNECTOR_APP_FRAME_PATH}${url.search}`;
      if (url.pathname === MINI_APP_VISUAL_FRAME_PATH)
        request.url = `${VISUAL_FRAME_PATH}${url.search}`;
      next();
    });
  },
});

/** Where the development server serves the release notes' media from (`RELEASE_MEDIA_ROOT`). */
const RELEASE_MEDIA_PATH = "/release-media/";
const RELEASE_MEDIA_FOLDER = NodePath.resolve(import.meta.dirname, "../../docs/releases/media");
const RELEASE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".webp": "image/webp",
  ".webm": "video/webm",
};

/**
 * The release notes' pictures and clips from the repository's folder, so
 * What's new shows a release's media in development before it reaches `main`,
 * where a build loads it from (docs/operations/release-media.md).
 */
const releaseMedia = (): Plugin => ({
  name: "j3-release-media",
  apply: "serve",
  configureServer: (server) => {
    server.middlewares.use((request, response, next) => {
      const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
      if (!path.startsWith(RELEASE_MEDIA_PATH)) return next();
      const file = NodePath.resolve(
        RELEASE_MEDIA_FOLDER,
        `.${path.slice(RELEASE_MEDIA_PATH.length - 1)}`,
      );
      const type = RELEASE_MEDIA_TYPES[NodePath.extname(file)];
      if (
        !file.startsWith(RELEASE_MEDIA_FOLDER + NodePath.sep) ||
        type === undefined ||
        !NodeFS.existsSync(file)
      ) {
        response.statusCode = 404;
        return response.end();
      }
      response.setHeader("content-type", type);
      NodeFS.createReadStream(file).pipe(response);
    });
  },
});

// The same plugin set as T3 Code's web client: file routes with per-route code
// splitting, the React Compiler (through oxc), and Tailwind CSS v4.
export default defineConfig(({ mode }) => {
  // In development, VITE_J3_SERVER names a server to run against (src/env.d.ts).
  const server = loadEnv(mode, import.meta.dirname, "VITE_").VITE_J3_SERVER;
  return {
    plugins: [
      tanstackRouter({
        autoCodeSplitting: true,
        // The router's own header, after the license identifier every source file carries.
        routeTreeFileHeader: [
          "// SPDX-License-Identifier: AGPL-3.0-or-later",
          "/* eslint-disable */",
          "// @ts-nocheck",
          "// noinspection JSUnusedGlobalSymbols",
        ],
      }),
      react({ compiler: true }),
      tailwindcss(),
      windowMessages(),
      preloadFirstLoad(),
      pwa(),
      visualFrame(),
      releaseMedia(),
      // What the release's third-party notices are made from (scripts/build-release.ts).
      bundleInputs("web"),
      precompress(),
    ],
    // The release's, which every job that builds the client gives the server's package.
    define: { "import.meta.env.J3_VERSION": JSON.stringify(serverPackage.version) },
    server: {
      port: 5833,
      strictPort: true,
      // The page's origin is the server's, as when the server serves the build.
      ...(server === undefined
        ? {}
        : {
            proxy: {
              "/api": server,
              "/attachments": server,
              "/work-images": server,
              "/ws": { target: server, ws: true },
            },
          }),
    },
    // The maps are for the release's symbols (scripts/symbols.ts): no copy that
    // ships carries them, so no bundle names one.
    build: { outDir: "dist", emptyOutDir: true, sourcemap: "hidden" },
    // A document is read in a module worker (src/components/documents), which
    // imports the shared readers; the worker's own build keeps it a module.
    worker: { format: "es", plugins: () => [bundleInputs("web")] },
  };
});
