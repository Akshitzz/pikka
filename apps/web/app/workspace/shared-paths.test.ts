import { expect, test } from "bun:test";
import { sharedPaths } from "./shared-paths";

test("reports paths shared by distinct tasks, counting each task once", () => {
  expect(
    sharedPaths([
      {
        title: "Theme",
        files: [
          { path: "theme.ts" },
          { path: "theme.ts" },
          { path: "menu.ts" },
        ],
      },
      {
        title: "Navigation",
        files: [{ path: "menu.ts" }, { path: "route.ts" }],
      },
      { title: "Tests", files: [{ path: "menu.ts" }] },
    ]),
  ).toEqual([["menu.ts", ["Theme", "Navigation", "Tests"]]]);
});
test("ignores matching filenames in different directories", () => {
  expect(
    sharedPaths([
      { title: "Theme", files: [{ path: "ui/index.ts" }] },
      { title: "Navigation", files: [{ path: "nav/index.ts" }] },
    ]),
  ).toEqual([]);
});
