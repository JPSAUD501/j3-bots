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
  VISUAL_FRAME_PATH,
  VISUAL_FRAME_POLICY,
} from "@j3-bots/contracts";
import { defineConfig, loadEnv, type Plugin } from "vite-plus";
import { bundleInputs } from "../../scripts/bundle-inputs.ts";
import { windowMessages } from "./i18n/plugin.ts";
import { pwa } from "./pwa/plugin.ts";

/**
 * The development server frames a bot's visual and a connector's app as the
 * J3 Bots server does (apps/server/src/web/WebClient.ts): each one's page
 * under its own policy, and every other page allowed to frame only its own
 * origin. So a visual or an app that reaches past its policy fails here as it
 * would in production.
 */
const visualFrame = (): Plugin => ({
  name: "j3-visual-frame",
  configureServer: (server) => {
    server.middlewares.use((request, response, next) => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      response.setHeader(
        "content-security-policy",
        path === VISUAL_FRAME_PATH
          ? VISUAL_FRAME_POLICY
          : path === CONNECTOR_APP_FRAME_PATH
            ? CONNECTOR_APP_FRAME_POLICY
            : "frame-src 'self'",
      );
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
      pwa(),
      visualFrame(),
      releaseMedia(),
      // What the release's third-party notices are made from (scripts/build-release.ts).
      bundleInputs("web"),
    ],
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
    build: { outDir: "dist", emptyOutDir: true, sourcemap: true },
    // A document is read in a module worker (src/components/documents), which
    // imports the shared readers; the worker's own build keeps it a module.
    worker: { format: "es", plugins: () => [bundleInputs("web")] },
  };
});
