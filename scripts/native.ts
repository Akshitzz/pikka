import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const env = { ...process.env };
if (process.platform === "win32") {
  const sdk = join(env.LOCALAPPDATA!, "Pikka", "sdk", "c");
  const cargo = join(env.USERPROFILE!, ".cargo", "bin");
  const path = env.Path ?? env.PATH;
  delete env.Path;
  env.PATH = [cargo, path].join(";");
  // Support the user-local SDK on machines with only the MSVC build tools.
  if (existsSync(join(sdk, "um", "x64"))) {
    const tools = join(env["ProgramFiles(x86)"]!, "Microsoft Visual Studio", "2019", "BuildTools", "VC", "Tools", "MSVC");
    if (existsSync(tools)) {
      const vc = join(tools, readdirSync(tools).sort().at(-1)!);
      env.PATH = [join(vc, "bin/Hostx64/x64"), env.PATH].join(";");
      env.LIB = [join(vc, "lib/x64"), env.LIB].filter(Boolean).join(";");
      env.INCLUDE = [join(vc, "include"), env.INCLUDE].filter(Boolean).join(";");
    }
    const version = readdirSync(join(sdk, "Include")).sort().at(-1)!;
    const includes = ["um", "ucrt", "shared", "winrt"].map(
      folder => join(sdk, "Include", version, folder)
    );
    env.INCLUDE = [...includes, env.INCLUDE].filter(Boolean).join(";");
    env.LIB = [join(sdk, "um/x64"), join(sdk, "ucrt/x64"), env.LIB].filter(Boolean).join(";");
    env.PATH = [join(sdk, "bin", version, "x64"), env.PATH].join(";");
  }
}
const child = Bun.spawn(process.argv.slice(2), {
  env, stdin: "inherit", stdout: "inherit", stderr: "inherit",
});
process.exit(await child.exited);
