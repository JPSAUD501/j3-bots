// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { MAX_ATTACHMENT_NAME_LENGTH } from "@j3-bots/contracts";
import { freeName, insecureDownload, runnableFile, savedAs, savedName } from "./files.ts";

describe("the names of the browser's downloads", () => {
  it("keeps a site's name out of other folders", () => {
    assert.strictEqual(savedName("../../.bashrc"), "_.._.bashrc");
    assert.strictEqual(savedName(".."), "download");
    assert.strictEqual(savedName("report\u0000.pdf"), "report.pdf");
  });

  it("shortens a long name and keeps its extension", () => {
    const name = savedName(`${"a".repeat(400)}.tar.gz`);
    assert.strictEqual(name.length, MAX_ATTACHMENT_NAME_LENGTH);
    assert.isTrue(name.endsWith(".gz"));
  });

  it("numbers a second file of the same name", () => {
    const taken = new Set(["report.pdf", "report (2).pdf"]);
    assert.strictEqual(
      freeName("report.pdf", (name) => taken.has(name)),
      "report (3).pdf",
    );
    assert.strictEqual(
      freeName("notes", (name) => name === "notes"),
      "notes (2)",
    );
  });
});

describe("what Save page as saves", () => {
  it("saves an HTML page as a page", () => {
    assert.deepStrictEqual(savedAs("text/html; charset=utf-8", "https://example.com/a"), {
      _tag: "page",
    });
    assert.deepStrictEqual(savedAs("application/xhtml+xml", "https://example.com/a"), {
      _tag: "page",
    });
  });

  it("saves a PDF or a picture as the file it is, named by its address or else its type", () => {
    assert.deepStrictEqual(savedAs("application/pdf", "https://example.com/files/report.PDF"), {
      _tag: "file",
      extension: "pdf",
    });
    assert.deepStrictEqual(savedAs("application/pdf", "https://example.com/report?id=4"), {
      _tag: "file",
      extension: "pdf",
    });
    assert.deepStrictEqual(savedAs("image/webp", "https://example.com/picture"), {
      _tag: "file",
      extension: "webp",
    });
    assert.deepStrictEqual(savedAs("text/plain", "https://example.com/notes"), {
      _tag: "file",
      extension: "txt",
    });
  });
});

describe("the downloads the browser warns about", () => {
  it("warns of a program or a script each system runs when it is opened", () => {
    assert.isTrue(runnableFile("setup.EXE", "win32"));
    assert.isTrue(runnableFile("report.pdf.js", "win32"));
    assert.isFalse(runnableFile("report.pdf", "win32"));
    assert.isTrue(runnableFile("Tool.dmg", "darwin"));
    assert.isFalse(runnableFile("Tool.exe", "darwin"));
    assert.isTrue(runnableFile("install.sh", "linux"));
    assert.isTrue(runnableFile("App.AppImage", "linux"));
    // Windows drops a trailing dot or space, which would hide the type.
    assert.isTrue(runnableFile("setup.exe. ", "win32"));
    assert.isFalse(runnableFile("exe", "win32"));
  });

  it("warns of a file sent over plain HTTP to a page that came over HTTPS", () => {
    assert.isTrue(insecureDownload("https://shop.example/", "http://cdn.example/a.zip"));
    assert.isFalse(insecureDownload("https://shop.example/", "https://cdn.example/a.zip"));
    assert.isFalse(insecureDownload("http://shop.example/", "http://cdn.example/a.zip"));
    // The computer's own addresses are secure, as Chromium counts them.
    assert.isFalse(insecureDownload("https://shop.example/", "http://localhost:8080/a.zip"));
    assert.isFalse(insecureDownload("https://shop.example/", "http://127.0.0.1/a.zip"));
    assert.isFalse(insecureDownload("https://shop.example/", "http://[::1]/a.zip"));
  });
});
