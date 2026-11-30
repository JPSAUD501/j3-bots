// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSlug } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// An app's newest version, written into a bot's workspace as `apps/<folder>/`
// so that any bot, not only its maker, can change it and publish the folder
// as the app's next version (decision 0131). As with reading a workspace file
// (`workspaceFile.ts`), keeping the write inside the workspace is a guardrail
// against a bot overwriting the wrong files, not a security boundary: the
// bot runs commands as the same OS user as the server.

/** What writing the folder came to. */
type FolderWrite =
  /** The folder holds the files now, also when an earlier call wrote them. */
  | { readonly _tag: "written" }
  /** The folder is there with other files: nothing in it is overwritten. */
  | { readonly _tag: "exists" }
  /** `apps/` is a link that leads out of the workspace. */
  | { readonly _tag: "outside" }
  | { readonly _tag: "unwritable" };

/**
 * Writes `files` (name, text) into a new `apps/<folder>/` of the workspace
 * whose real path, kept from provisioning, is `root`. A folder already there
 * is left as it is, unless it holds exactly these files, as when the same
 * call is made again.
 */
export const writeAppFolder = Effect.fn("writeAppFolder")(function* (
  root: string,
  folder: BotAppSlug,
  files: ReadonlyArray<readonly [name: string, text: string]>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unwritable: FolderWrite = { _tag: "unwritable" };

  const made = yield* fs.makeDirectory(path.join(root, "apps"), { recursive: true }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (!made) return unwritable;
  const apps = yield* fs.realPath(path.join(root, "apps")).pipe(Effect.option);
  if (apps._tag === "None") return unwritable;
  const relative = path.relative(root, apps.value);
  const [first] = relative.split(path.sep);
  if (relative === "" || first === ".." || path.isAbsolute(relative)) {
    return { _tag: "outside" } satisfies FolderWrite;
  }

  const target = path.join(apps.value, folder);
  if (yield* fs.exists(target).pipe(Effect.orElseSucceed(() => true))) {
    const same = yield* Effect.forEach(files, ([name, text]) =>
      fs.readFileString(path.join(target, name)).pipe(
        Effect.map((there) => there === text),
        Effect.orElseSucceed(() => false),
      ),
    );
    return (same.every(Boolean) ? { _tag: "written" } : { _tag: "exists" }) satisfies FolderWrite;
  }
  const wrote = yield* fs.makeDirectory(target).pipe(
    Effect.andThen(
      Effect.forEach(
        files,
        ([name, text]) => fs.writeFileString(path.join(target, name), text, { flag: "wx" }),
        { discard: true },
      ),
    ),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return wrote ? ({ _tag: "written" } satisfies FolderWrite) : unwritable;
});
