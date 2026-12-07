#!/usr/bin/env node
/* DigitalSheba — QR encoder verification (batch-3 item 9, v8.16; dev tool).
 * Extracts the vendored QR encoder from app.js (between the QR ENCODER
 * markers), runs it in node, and compares every module against reference
 * matrices produced by the Python `qrcode` library (ERROR_CORRECT_M,
 * byte mode) stored in /tmp/qr-ref.json. Exit 0 = all match.
 * Usage: node qr-verify.js [dir]
 */
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = process.argv[2] || path.join(__dirname);
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const ref = JSON.parse(fs.readFileSync("/tmp/qr-ref.json", "utf8"));

const start = appSrc.indexOf("// ---- QR ENCODER START ----");
const end = appSrc.indexOf("// ---- QR ENCODER END ----");
if (start === -1 || end === -1 || end <= start) {
  console.error("QR encoder markers not found in app.js");
  process.exit(1);
}
const encSrc = appSrc.slice(start, end);
const factory = new Function(encSrc + "\nreturn { qrEncodeText };");
const { qrEncodeText } = factory();

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? " — " + detail : ""));
  if (!ok) failures++;
}

for (const key of Object.keys(ref)) {
  const t = ref[key];
  const got = qrEncodeText(t.text);
  if (!got) { check("encode " + key, false, "returned null"); continue; }
  const gotBits = got.modules.map((m) => (m ? "1" : "0")).join("");
  check("encode " + key + " (v" + t.version + " " + t.size + "x" + t.size + ", mask " + got.mask + ")",
    got.version === t.version && got.size === t.size && gotBits === t.bits,
    got.version !== t.version ? "version " + got.version + " != " + t.version
      : got.size !== t.size ? "size " + got.size + " != " + t.size
      : "matrix differs at " + [...gotBits].findIndex((ch, i) => ch !== t.bits[i]));
}
// too long for v10-M (213 bytes max): 214 bytes -> null
check("encode too-long (214 bytes) returns null", qrEncodeText("a".repeat(214)) === null);
check("encode empty string returns a version-1 matrix", (() => {
  const g = qrEncodeText("");
  return !!g && g.version === 1 && g.size === 21;
})());

console.log(failures === 0 ? "\nQR VERIFY: PASS" : "\nQR VERIFY: FAIL (" + failures + " failures)");
process.exit(failures === 0 ? 0 : 1);
