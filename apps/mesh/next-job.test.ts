import { test, expect } from "bun:test";
import { NextJob } from "./next-job";
import { createSite, planFor, caption, validHeading } from "./next-project";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const plan = planFor("Example/pikka-demo", "Windows");
const request = {
  type: "createNext",
  host: plan.host,
  repo: plan.repo,
  heading: "Pikka Works",
  brief: "Demo",
};
test("only one job on the authorized host, with no client arguments or alternate destinations", async () => {
  let id = "",
    runs = 0;
  const job = new NextJob(
    plan,
    () => {},
    async (p, h, s, progress) => {
      runs++;
      expect(p).toEqual(plan);
      expect(h).toBe("Pikka Works");
      expect(s).toBe("Demo caption");
      progress("Building");
      return { sha: "abc", url: "https://github.com/Example/pikka-demo" };
    },
  );
  expect(job.start(request)).toBeFalse();
  job.connect((key) => {
    id = key;
  });
  for (const extra of [
    { repo: "Example/other" },
    { host: "Ubuntu" },
    { args: "x" },
    { heading: "<b>HTML</b>" },
    { private: false },
    { brief: "x".repeat(501) },
  ])
    expect(job.start({ ...request, ...extra })).toBeFalse();
  expect(job.start(request)).toBeTrue();
  expect(job.start(request)).toBeFalse();
  expect(job.answer("different", "a")).toBeFalse();
  expect(job.answer(id, "Demo caption")).toBeTrue();
  expect(job.answer(id, "Demo caption")).toBeFalse();
  await Bun.sleep(1);
  expect(job.state.status).toBe("done");
  expect(runs).toBe(1);
  expect(job.start(request)).toBeFalse();
});
test("scaffold refuses existing folders and treats model output as plain data", async () => {
  for (const repo of [
    "Example/../a",
    "Example/con",
    "Example/foo.git",
    "Example/--help",
    "/root",
  ])
    expect(() => planFor(repo, "test")).toThrow();
  expect(() => caption("<script>")).toThrow();
  expect(validHeading("x\ny")).toBeFalse();
  const dir = join(await mkdtemp(join(tmpdir(), "pikka-spec-")), "site");
  const line = 'A quote " and {braces}';
  await createSite(dir, plan, request.heading, line);
  expect(
    JSON.parse(await readFile(join(dir, "app/site.json"), "utf8")).subtitle,
  ).toBe(line);
  expect(await readFile(join(dir, "app/page.jsx"), "utf8")).not.toContain(line);
  await expect(
    createSite(dir, plan, request.heading, "replace"),
  ).rejects.toThrow();
  expect(
    JSON.parse(await readFile(join(dir, "app/site.json"), "utf8")).subtitle,
  ).toBe(line);
});
test("heading sessions require the latest revision and isolate the target", async () => {
  let id = "",
    count = 0;
  const job = new NextJob(
    plan,
    () => {},
    undefined,
    async (p, base, heading) => {
      count++;
      return { sha: "rev" + count, url: "https://github.com/" + p.repo };
    },
  );
  job.resume({ sha: "rev0", heading: "Pikka Works" });
  job.connect((key) => {
    id = key;
  });
  const edit = {
    type: "updateNext",
    base: "rev0",
    heading: "Pikka Overpowered",
    host: plan.host,
    repo: plan.repo,
  };
  for (const bad of [
    { heading: "Pikka Works" },
    { base: "stale" },
    { repo: "other/repo" },
    { heading: "<script>" },
    { host: "other" },
    { files: [] },
    { type: "createNext" },
  ])
    expect(job.start({ ...edit, ...bad })).toBeFalse();
  expect(job.start(edit)).toBeTrue();
  expect(job.start(edit)).toBeFalse();
  expect(job.answer(id, JSON.stringify({ heading: edit.heading }))).toBeTrue();
  await Bun.sleep(1);
  expect(job.state.sha).toBe("rev1");
  expect(job.start({ ...edit, heading: "New" })).toBeFalse();
  expect(job.start({ ...edit, base: "rev1", heading: "New" })).toBeTrue();
  job.answer(id, JSON.stringify({ heading: "New" }));
  await Bun.sleep(1);
  expect(job.state.sha).toBe("rev2");
  expect(count).toBe(2);
  expect(job.start({ ...edit, base: "rev2" })).toBeTrue();
  job.answer(id, JSON.stringify({ heading: "changed by model" }));
  await Bun.sleep(1);
  expect(job.state.status).toBe("error");
  expect(count).toBe(2);
});
