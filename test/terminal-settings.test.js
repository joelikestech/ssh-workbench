"use strict";

// The terminal's settings, and what a program on the host may do with the clipboard.

const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULTS, normalizeSettings, parseSettings } = require("../lib/settings");
const { parseClipboardRequest } = require("../lib/terminal-copy");

const base64 = (text) => Buffer.from(text, "utf8").toString("base64");

test("the defaults: Enter is Enter, the host cannot copy", () => {
  assert.deepEqual({ ...DEFAULTS }, {
    enterCopiesSelection: false,
    remoteClipboard: false,
    confirmClose: true,
  });
});

test("stored settings are read back, and anything not understood falls back to its default", () => {
  assert.deepEqual(parseSettings(JSON.stringify({ enterCopiesSelection: true, confirmClose: false })),
    { ...DEFAULTS, enterCopiesSelection: true, confirmClose: false });
  for (const junk of [null, undefined, "", "not json", "[]", "42", JSON.stringify({ enterCopiesSelection: "everything" }),
    JSON.stringify({ remoteClipboard: "yes" }), JSON.stringify({ confirmClose: 0 })]) {
    assert.deepEqual(parseSettings(junk), { ...DEFAULTS }, `stored as ${junk}`);
  }
  // A value that is not a setting is not carried along.
  assert.deepEqual(Object.keys(normalizeSettings({ remoteClipboard: true, __proto__: { x: 1 }, extra: 1 })).sort(),
    Object.keys(DEFAULTS).sort());
});

test("a clipboard request from the host is decoded, whichever selection it names", () => {
  assert.deepEqual(parseClipboardRequest(`c;${base64("hello")}`), { kind: "write", text: "hello" });
  assert.deepEqual(parseClipboardRequest(`;${base64("no selection named")}`), { kind: "write", text: "no selection named" });
  assert.deepEqual(parseClipboardRequest(`pc;${base64("naïve ✓ 日本")}`), { kind: "write", text: "naïve ✓ 日本" });
});

test("asking what the clipboard holds is recognised, so that it can be refused", () => {
  assert.deepEqual(parseClipboardRequest("c;?"), { kind: "read" });
});

test("a clipboard request that is malformed, empty or too long is dropped", () => {
  assert.equal(parseClipboardRequest("no-semicolon"), null);
  assert.equal(parseClipboardRequest("c;"), null, "an empty payload would clear the clipboard");
  assert.equal(parseClipboardRequest("c;not base64!"), null);
  assert.equal(parseClipboardRequest(`c;${base64("x".repeat(101))}`, 100), null, "longer than the limit");
  assert.deepEqual(parseClipboardRequest(`c;${base64("x".repeat(100))}`, 100), { kind: "write", text: "x".repeat(100) });
  assert.equal(parseClipboardRequest(`c;${"A".repeat(5_000_000)}`, 100), null, "not decoded at all when it cannot fit");
});
