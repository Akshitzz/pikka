import { expect, test } from "bun:test";
import { diffLines } from "./diff";

test("unified diffs preserve file headers, context numbers and multiple hunks", () => {
  const lines = diffLines(
    "--- a/file\n+++ b/file\n@@ -1,3 +1,2 @@\n a\n-b\n-c\n+d\n\\ No newline at end of file\n@@ -9 +8 @@\n-old\n+++new\n",
  );
  expect(lines.map((l) => [l.kind, l.left, l.right])).toEqual([
    ["", null, null],
    ["", null, null],
    ["@", null, null],
    [" ", 1, 1],
    ["-", 2, null],
    ["-", 3, null],
    ["+", null, 2],
    ["", null, null],
    ["@", null, null],
    ["-", 9, null],
    ["+", null, 8],
  ]);
});

test("binary patch messages have no line numbers", () => {
  expect(diffLines("Binary files a/logo and b/logo differ")[0]?.kind).toBe("");
});
