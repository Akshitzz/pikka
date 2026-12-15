import { join } from "node:path";
import { homedir } from "node:os";
import { mkdir, readFile, writeFile, lstat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const template = join(import.meta.dir, "next-template");

export function planFor(repo: string, host: string) {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-z][a-z0-9-]{0,55}$/.test(repo) ||
    !host ||
    host.length > 48
  )
    throw Error("Set a host and owner/project with a lowercase project slug.");
  const [owner, name] = repo.split("/") as [string, string];
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name))
    throw Error("Reserved name");
  return { host, repo, owner, name };
}
export type Plan = ReturnType<typeof planFor>;
export function validHeading(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,!?:-]{0,69}$/u.test(value) &&
    value === value.trim()
  );
}
export function caption(reply: string) {
  const line = reply.trim();
  if (!line || line.length > 160 || /[\x00-\x1f<>]|https?:|www\./i.test(line))
    throw Error("Invalid caption");
  return line;
}
function environment(github: boolean) {
  const env: NodeJS.ProcessEnv = {
    NEXT_TELEMETRY_DISABLED: "1",
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
    GH_HOST: "github.com",
  };
  for (const [key, value] of Object.entries(process.env)) {
    if (
      /^(path|pathext|userprofile|home|systemroot|windir|comspec|tmp|temp|tmpdir|appdata|localappdata|programfiles|programfiles\(x86\)|systemdrive|lang|bun_install|xdg_config_home)$/i.test(
        key,
      ) ||
      (github && /^(GH_TOKEN|GITHUB_TOKEN|GH_CONFIG_DIR)$/.test(key))
    )
      env[key] = value;
  }
  return env;
}
export async function createSite(
  dir: string,
  plan: Plan,
  heading: string,
  subtitle: string,
) {
  if (!validHeading(heading)) throw Error("Bad heading");
  const content = JSON.stringify(
    { name: plan.name, heading, subtitle: caption(subtitle) },
    null,
    2,
  );
  await mkdir(dir);
  await mkdir(join(dir, "app"));
  const files: Record<string, string> = {
    "app/site.json": content,
    "package.json": (
      await readFile(join(template, "manifest.json"), "utf8")
    ).replace('"pikka-site"', JSON.stringify(plan.name)),
    "bun.lock": (
      await readFile(join(template, "bun.lock.template"), "utf8")
    ).replace('"pikka-site"', JSON.stringify(plan.name)),
    "app/page.jsx": await readFile(join(template, "page.jsx.template"), "utf8"),
    "app/layout.jsx":
      'import "./globals.css";\nimport site from "./site.json";\nexport const metadata = { title: site.heading };\nexport default function Layout({children}) {\n  return <html lang="en"><body>{children}</body></html>;\n}\n',
    "app/globals.css": '@import "tailwindcss";\n',
    "next.config.mjs":
      'export default { output: "export", devIndicators: false, turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"] } } } };\n',
    ".gitignore": "node_modules/\n.next/\nout/\n.env*\n*.log\n",
    "README.md":
      "# " +
      heading +
      "\n\nA Next.js App Router site built with Pikka and Tailwind CSS.\n\nRun `bun install --frozen-lockfile --ignore-scripts` and `bun run dev`. Build with `bun run build`. The exported site is in `out/`.\n",
  };
  for (const [file, data] of Object.entries(files))
    await writeFile(join(dir, file), data, { flag: "wx" });
  return Object.keys(files);
}

export async function publishSite(
  plan: Plan,
  heading: string,
  subtitle: string,
  progress: (step: string) => void,
) {
  const root = join(homedir(), "PikkaProjects"),
    cwd = join(root, plan.name);
  const url = "https://github.com/" + plan.repo;
  const run = runner(cwd);
  progress("Creating a new project folder");
  await mkdir(root, { recursive: true });
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("Invalid project root");
  const files = await createSite(cwd, plan, heading, subtitle);
  await checkBuild(cwd, heading, progress);
  progress("Committing source on main");
  await run("git", "init", "-b", "main");
  await run("git", "add", "--", ...files);
  await run(
    "git",
    "commit",
    "-m",
    "Build " + plan.name + " with Next.js and Tailwind CSS",
  );
  const sha = await run("git", "rev-parse", "HEAD");
  progress("Checking the GitHub account");
  if ((await run("gh", "api", "user", "--jq", ".login")) !== plan.owner)
    throw Error("Wrong account");
  progress("Creating a private GitHub repository");
  const created = JSON.parse(
    await run(
      "gh",
      "api",
      "user/repos",
      "-X",
      "POST",
      "-f",
      "name=" + plan.name,
      "-F",
      "private=true",
    ),
  );
  if (
    created.private !== true ||
    created.full_name !== plan.repo ||
    created.html_url !== url
  )
    throw Error("Wrong repo");
  progress("Pushing the initial commit");
  await run("git", "remote", "add", "origin", url + ".git");
  await run(
    "git",
    "-c",
    "credential.helper=",
    "-c",
    "credential.helper=!gh auth git-credential",
    "push",
    "-u",
    "origin",
    "main",
  );
  progress("Verifying the private repository and commit");
  const remote = JSON.parse(await run("gh", "api", "repos/" + plan.repo));
  if (
    remote.id !== created.id ||
    !remote.private ||
    (await run(
      "gh",
      "api",
      "repos/" + plan.repo + "/commits/main",
      "--jq",
      ".sha",
    )) !== sha
  )
    throw Error("Verification failed");
  return { sha, url };
}

export function runner(cwd: string) {
  return async function run(binary: string, ...args: string[]) {
    const result = await exec(binary, args, {
      cwd,
      env: environment(binary === "gh" || binary === "git"),
      timeout: 300000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return result.stdout.trim();
  };
}
export async function checkBuild(
  cwd: string,
  heading: string,
  progress: (s: string) => void,
) {
  const run = runner(cwd);
  progress("Installing locked dependencies");
  await run(
    process.execPath,
    "install",
    "--frozen-lockfile",
    "--ignore-scripts",
  );
  progress("Building Next.js for production");
  await run(process.execPath, "run", "build");
  progress("Checking the exported homepage");
  const html = await readFile(join(cwd, "out", "index.html"), "utf8");
  if (!html.includes(">" + heading + "</h1>")) throw Error("Heading missing");
}
