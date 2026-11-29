// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- a tool run by plain Node, outside any Effect program.
//
// Makes the pictures and clips of a release's notes, small enough for the
// repository to keep (packages/i18n/src/releaseNotes/limits.ts), from a page
// a browser can open: the web client's gallery or a development server.
// docs/operations/release-media.md is the recipe.
//
//   node scripts/release-media.ts shot --url <page> --out <file.webp> [options]
//   node scripts/release-media.ts clip --url <page> --out <file.webm> [options]
//   node scripts/release-media.ts encode --in <recording> --out <file.webm> [--crop w:h:x:y]
//
// shot and clip take:
//   --selector <css>     what to keep: the first element of the page it matches (default the viewport)
//   --width <px>         the viewport's width (default 1280)
//   --height <px>        the viewport's height (default 800)
//   --scale <n>          device pixels per CSS pixel (default 2)
//   --theme light|dark   the page's color scheme (default light)
//   --step <action>      before a shot, or during a clip, in order, repeated:
//                        hover:<css>, click:<css>, type:<text> (where the focus is),
//                        press:<key>, wait:<ms>
//   --seconds <n>        how long a clip goes on after its steps (default 5)
//   --browser <path>     the Chromium to drive, when Playwright's own is not installed
//
// A clip is the frames the browser takes of what is kept while the steps
// play, about ten a second, so it suits a short, calm interaction; a recording
// made another way, such as the desktop app's window under Xvfb, goes through
// `encode`. A clip also writes its poster, its first frame, as `<name>.webp`.
// Each file's pixels are printed, for the notes' `width` and `height`.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { chromium, type Page } from "playwright-core";
import {
  MAX_IMAGE_BYTES,
  MAX_MEDIA_SIDE,
  MAX_VIDEO_BYTES,
} from "../packages/i18n/src/releaseNotes/limits.ts";

type Step =
  | { readonly _tag: "hover" | "click"; readonly selector: string }
  | { readonly _tag: "type"; readonly text: string }
  | { readonly _tag: "press"; readonly key: string }
  | { readonly _tag: "wait"; readonly ms: number };

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const stepOf = (text: string): Step => {
  const colon = text.indexOf(":");
  const kind = colon === -1 ? text : text.slice(0, colon);
  const rest = colon === -1 ? "" : text.slice(colon + 1);
  switch (kind) {
    case "hover":
    case "click":
      return { _tag: kind, selector: rest };
    case "type":
      return { _tag: "type", text: rest };
    case "press":
      return { _tag: "press", key: rest };
    case "wait": {
      const ms = Number(rest);
      return Number.isFinite(ms) && ms >= 0
        ? { _tag: "wait", ms }
        : fail(`--step ${text}: wait needs milliseconds.`);
    }
    default:
      return fail(`--step ${text}: not an action this script knows.`);
  }
};

const run = async (page: Page, steps: ReadonlyArray<Step>): Promise<void> => {
  for (const step of steps) {
    switch (step._tag) {
      case "hover":
        await page.locator(step.selector).first().hover();
        break;
      case "click":
        await page.locator(step.selector).first().click();
        break;
      case "type":
        await page.keyboard.type(step.text, { delay: 60 });
        break;
      case "press":
        await page.keyboard.press(step.key);
        break;
      case "wait":
        await page.waitForTimeout(step.ms);
        break;
    }
  }
};

const ffmpeg = (args: ReadonlyArray<string>): void => {
  const result = NodeChildProcess.spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", ...args],
    {
      stdio: "inherit",
    },
  );
  if (result.error !== undefined) fail(`ffmpeg did not run: ${result.error.message}. Install it.`);
  if (result.status !== 0) fail(`ffmpeg exited with ${result.status}.`);
};

/** The pixels of a picture or a clip, as ffprobe reads its first stream. */
const pixelsOf = (file: string): { readonly width: number; readonly height: number } => {
  const probed = NodeChildProcess.spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      file,
    ],
    { encoding: "utf8" },
  );
  const [width, height] = probed.stdout.trim().split(",").map(Number);
  if (
    width === undefined ||
    height === undefined ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  )
    return fail(`ffprobe could not read the pixels of ${file}.`);
  return { width, height };
};

/** Says what was written, and whether it is over what the repository keeps. */
const report = (file: string, limit: number): void => {
  const { width, height } = pixelsOf(file);
  const bytes = NodeFS.statSync(file).size;
  console.log(`${file}: ${width}×${height}, ${Math.round(bytes / 1000)} kB`);
  if (bytes > limit)
    console.error(`  over ${Math.round(limit / 1000)} kB: shorten it, crop it, or raise --crf.`);
  if (Math.max(width, height) > MAX_MEDIA_SIDE)
    console.error(`  over ${MAX_MEDIA_SIDE} px on a side.`);
};

/** Fits within the longest side the notes take, keeping even pixels for the encoder. */
const FIT = `scale='min(${MAX_MEDIA_SIDE},iw)':'min(${MAX_MEDIA_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;

/** A clip as the notes take it, from `input` (any recording ffmpeg reads): VP9 without sound, and its first frame as the poster. */
const encodeClip = (input: ReadonlyArray<string>, out: string, crop: string | undefined): void => {
  const filters = [...(crop === undefined ? [] : [`crop=${crop}`]), "fps=24", FIT].join(",");
  ffmpeg([
    ...input,
    "-vf",
    filters,
    "-an",
    "-c:v",
    "libvpx-vp9",
    "-crf",
    "42",
    "-b:v",
    "0",
    "-row-mt",
    "1",
    out,
  ]);
  const poster = out.replace(/\.webm$/, ".webp");
  ffmpeg(["-i", out, "-frames:v", "1", "-c:v", "libwebp", "-quality", "82", poster]);
  report(out, MAX_VIDEO_BYTES);
  report(poster, MAX_IMAGE_BYTES);
};

const { positionals, values } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string" },
    out: { type: "string" },
    in: { type: "string" },
    crop: { type: "string" },
    selector: { type: "string" },
    width: { type: "string", default: "1280" },
    height: { type: "string", default: "800" },
    scale: { type: "string", default: "2" },
    theme: { type: "string", default: "light" },
    step: { type: "string", multiple: true, default: [] },
    seconds: { type: "string", default: "5" },
    browser: { type: "string" },
  },
});
const [command] = positionals;
const out = values.out ?? fail("--out names the file to write.");
const extension = command === "shot" ? ".webp" : ".webm";
if (!out.endsWith(extension)) fail(`--out must end in ${extension}.`);

if (command === "encode") {
  encodeClip(["-i", values.in ?? fail("--in names the recording.")], out, values.crop);
} else if (command === "shot" || command === "clip") {
  const url = values.url ?? fail("--url names the page.");
  const theme = values.theme === "dark" ? "dark" : "light";
  const viewport = { width: Number(values.width), height: Number(values.height) };
  const steps = values.step.map(stepOf);
  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-release-media-"));
  const browser = await chromium.launch(
    values.browser === undefined ? {} : { executablePath: values.browser },
  );
  try {
    const context = await browser.newContext({
      viewport,
      colorScheme: theme,
      reducedMotion: "no-preference",
      deviceScaleFactor: Number(values.scale),
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    // The fonts loaded, and no spelling marks under what a step types. A
    // string, since it runs in the page, whose types these scripts don't have.
    await page.evaluate(`document.fonts.ready.then(() => {
      for (const field of document.querySelectorAll("[contenteditable], textarea, input"))
        field.spellcheck = false;
    })`);
    const target = values.selector === undefined ? null : page.locator(values.selector).first();
    if (target !== null) await target.scrollIntoViewIfNeeded();
    if (command === "shot") {
      await run(page, steps);
      const png = NodePath.join(work, "shot.png");
      await (target ?? page).screenshot({ path: png, animations: "disabled" });
      ffmpeg(["-i", png, "-vf", FIT, "-c:v", "libwebp", "-quality", "82", out]);
      report(out, MAX_IMAGE_BYTES);
      await context.close();
    } else {
      // Frames of what is kept, as fast as the browser takes them, each held
      // until the next: the steps play while they are taken.
      const box = target === null ? null : await target.boundingBox();
      const clip = box ?? { x: 0, y: 0, ...viewport };
      const frames: Array<{ readonly file: string; readonly at: number }> = [];
      const done = new AbortController();
      const taking = (async () => {
        while (!done.signal.aborted) {
          const file = NodePath.join(work, `frame-${String(frames.length).padStart(5, "0")}.png`);
          await page.screenshot({ path: file, clip, animations: "allow", caret: "initial" });
          frames.push({ file, at: Date.now() });
        }
      })();
      try {
        await run(page, steps);
        await page.waitForTimeout(Number(values.seconds) * 1000);
      } finally {
        done.abort();
        await taking;
      }
      await context.close();
      const list = frames.map(({ file, at }, index) => {
        const next = frames[index + 1];
        const held = next === undefined ? 0.1 : (next.at - at) / 1000;
        return `file '${file}'\nduration ${held.toFixed(3)}`;
      });
      const last = frames.at(-1) ?? fail("No frame was taken.");
      const listFile = NodePath.join(work, "frames.txt");
      NodeFS.writeFileSync(listFile, `${list.join("\n")}\nfile '${last.file}'\n`);
      encodeClip(["-f", "concat", "-safe", "0", "-i", listFile], out, undefined);
    }
  } finally {
    await browser.close();
    NodeFS.rmSync(work, { recursive: true, force: true });
  }
} else {
  fail("Usage: node scripts/release-media.ts shot|clip|encode … (see the top of this file).");
}
