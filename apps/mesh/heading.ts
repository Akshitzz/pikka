import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { lstat, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import {
  caption,
  checkBuild,
  createSite,
  runner,
  validHeading,
  type Plan,
} from "./next-project";

export type Revision = { sha: string; heading: string };
const content = "app/site.json",
  docs = "README.md";
const clean = (s: string) => s.replaceAll("\r\n", "\n").trimEnd();

async function regular(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
    throw Error("Expected a regular source file");
  return readFile(path, "utf8");
}

export async function checkout(plan: Plan) {
  const root = join(homedir(), "PikkaProjects"),
    dir = join(root, plan.name);
  for (const path of [root, dir, join(dir, ".git"), join(dir, "app")]) {
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error("Unexpected project path");
  }
  const run = runner(dir);
  const origin = "https://github.com/" + plan.repo + ".git";
  if (
    resolve(await run("git", "rev-parse", "--show-toplevel")) !==
      resolve(dir) ||
    (await run("git", "branch", "--show-current")) !== "main" ||
    (await run("git", "remote", "get-url", "--all", "origin")) !== origin ||
    (await run("git", "remote", "get-url", "--push", "--all", "origin")) !==
      origin ||
    (await run("git", "status", "--porcelain"))
  )
    throw Error("Expected clean main and approved origin");
  const site = JSON.parse(await regular(join(dir, content)));
  if (
    site.name !== plan.name ||
    !validHeading(site.heading) ||
    typeof site.subtitle !== "string" ||
    caption(site.subtitle) !== site.subtitle ||
    Object.keys(site).length !== 3
  )
    throw Error("Not a Pikka site");
  return {
    dir,
    site,
    sha: await run("git", "rev-parse", "HEAD"),
    heading: site.heading as string,
  };
}
export async function updateHeading(
  plan: Plan,
  base: Revision,
  heading: string,
  step: (s: string) => void,
) {
  if (!validHeading(heading) || heading === base.heading)
    throw Error("Invalid heading");
  step("Checking the local branch and GitHub revision");
  const { dir, site, sha } = await checkout(plan);
  if (sha !== base.sha || site.heading !== base.heading)
    throw Error("Stale project");
  const run = runner(dir),
    url = "https://github.com/" + plan.repo;
  const remote = async (expected: string) => {
    const meta = JSON.parse(await run("gh", "api", "repos/" + plan.repo));
    if (
      meta.private !== true ||
      meta.full_name !== plan.repo ||
      meta.default_branch !== "main" ||
      (await run(
        "gh",
        "api",
        "repos/" + plan.repo + "/commits/main",
        "--jq",
        ".sha",
      )) !== expected
    )
      throw Error("Unexpected remote revision");
    return meta.id;
  };
  if ((await run("gh", "api", "user", "--jq", ".login")) !== plan.owner)
    throw Error("Unexpected GitHub account");
  const repoId = await remote(sha);
  const scratch = await mkdtemp(join(tmpdir(), "pikka-heading-"));
  try {
    const candidate = join(scratch, plan.name);
    const files = await createSite(candidate, plan, heading, site.subtitle);
    const original = await regular(join(dir, docs));
    if (
      !original.startsWith("# " + base.heading + "\n") &&
      !original.startsWith("# " + base.heading + "\r\n")
    )
      throw Error("Unexpected README");
    const updated = original.replace(/^#[^\r\n]*/, "# " + heading);
    for (const file of files) {
      if (file === content || file === docs) continue;
      if (
        clean(await regular(join(dir, file))) !==
        clean(await regular(join(candidate, file)))
      )
        throw Error("Template changed");
    }
    const paths = await run("git", "ls-files");
    if (paths.split("\n").sort().join("\n") !== files.sort().join("\n"))
      throw Error("Unexpected project files");
    await checkBuild(candidate, heading, step);
    step("Checking for concurrent edits");
    if ((await checkout(plan)).sha !== sha || (await remote(sha)) !== repoId)
      throw Error("Project changed");
    step("Updating the heading and committing on main");
    await writeFile(
      join(dir, content),
      await regular(join(candidate, content)),
    );
    await writeFile(join(dir, docs), updated);
    await run(
      "git",
      "commit",
      "--only",
      "-m",
      "Update homepage heading to " + heading,
      "--",
      content,
      docs,
    );
    const next = await run("git", "rev-parse", "HEAD");
    if (
      (await run("git", "rev-parse", "HEAD^")) !== sha ||
      (await checkout(plan)).sha !== next
    )
      throw Error("Unexpected commit");
    step("Pushing the verified commit");
    await run(
      "git",
      "-c",
      "credential.helper=",
      "-c",
      "credential.helper=!gh auth git-credential",
      "push",
      "origin",
      next + ":refs/heads/main",
    );
    step("Verifying GitHub main");
    if ((await remote(next)) !== repoId) throw Error("Unexpected repository");
    return { sha: next, url };
  } finally {
    if (
      dirname(resolve(scratch)) === resolve(tmpdir()) &&
      resolve(scratch).startsWith(resolve(tmpdir(), "pikka-heading-"))
    )
      await rm(scratch, { recursive: true, force: true, maxRetries: 3 }).catch(
        () => {},
      );
  }
}
