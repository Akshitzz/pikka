import { test, expect } from "bun:test";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CodeSession, codeConfig, parseChanges } from "./code";
import { runner } from "./next-project";
test("source scope rejects unapproved paths and malformed responses", async () => {
  for (const p of [
    "../other.ts",
    ".github/workflows/foo.yml",
    "node_modules/module.js",
    "app/../src.js",
    "package.json",
    "C:/a.ts",
    "app/.env",
    "app/NUL.js",
    "next.config.js",
  ])
    expect(() => codeConfig("owner/demo", "PC", [p])).toThrow();
  for (const files of [
    { "other.ts": "a" },
    { "x.ts": "export const n = ;" },
    { "x.ts": null },
    {},
  ])
    await expect(
      parseChanges(JSON.stringify(files), ["x.ts"]),
    ).rejects.toThrow();
});
test("reviewed multi-file changes create a local branch and leave main untouched", async () => {
  const root = await mkdtemp(join(tmpdir(), "pikka-session-test-"));
  const dir = join(root, "demo");
  await mkdir(dir);
  const git = (...args: string[]) => runner(dir)("git", ...args);
  await git("init", "-b", "main");
  await writeFile(join(dir, "a.ts"), "export const n = 1;\n");
  await writeFile(join(dir, "other.txt"), "unchanged\n");
  await git("add", ".");
  await git(
    "-c",
    "user.name=Pikka",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "fixture",
  );
  const c = await CodeSession.open(
    codeConfig("owner/demo", "PC", ["a.ts", "lib/b.ts"]),
    () => {},
    root,
  );
  let prompt = "";
  c.connect((_, p) => {
    prompt = p;
  });
  const base = { repo: c.state.repo, base: c.state.base };
  const wait = async (phase: string) => {
    for (let i = 0; i < 500; i++) {
      if (c.state.phase === phase) return;
      if (c.state.phase === "error") throw Error(c.state.message);
      await Bun.sleep(30);
    }
    throw Error("Timed out " + phase);
  };
  const start = { ...base, type: "codeTask", task: "Add a constant" };
  expect(c.handle({ ...start, repo: "owner/not-approved" })).toBeFalse();
  expect(c.handle({ ...start, path: "other.txt" })).toBeFalse();
  expect(c.handle(start)).toBeTrue();
  expect(c.handle(start)).toBeFalse();
  await wait("writing");
  expect(prompt).toContain("export const n");
  expect(prompt).not.toContain("unchanged");
  const files = {
    "a.ts": "export const n = 2;",
    "lib/b.ts": "export const b = 3;",
  };
  c.answer(c.state.id!, JSON.stringify(files));
  await wait("review");
  expect(c.state.diff).toContain("+export const b");
  const approve = { ...base, id: c.state.id, type: "codeSave" };
  expect(c.handle({ ...approve, id: "stale" })).toBeFalse();
  expect(c.handle({ ...approve, type: "codePublish" })).toBeFalse();
  expect(c.handle(approve)).toBeTrue();
  await wait("saved");
  expect(await git("rev-parse", "main")).toBe(base.base);
  expect(await git("show", c.state.branch + ":lib/b.ts")).toBe(
    files["lib/b.ts"],
  );
  expect(await git("show", c.state.branch + ":other.txt")).toBe("unchanged");
  expect(await readFile(join(dir, "a.ts"), "utf8")).toContain("n = 1");
  expect(await git("status", "--porcelain")).toBe("");
  expect(c.handle(approve)).toBeFalse();
}, 45000);
