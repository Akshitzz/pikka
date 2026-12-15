import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rmdir } from "node:fs/promises";

// Optional text backends. Prompts are data, never commands or CLI flags.
async function claude(prompt: string) {
  const cwd = await mkdtemp(join(tmpdir(), "pikka-answer-"));
  try {
    const child = Bun.spawn(
      [
        "claude",
        "-p",
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
        '{"mcpServers":{}}',
        "--no-session-persistence",
        "--setting-sources",
        "user",
      ],
      {
        cwd,
        stdin: new Blob([prompt]),
        stdout: "pipe",
        stderr: "ignore",
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) =>
              !name.startsWith("PIKKA_") && name !== "OPENROUTER_API_KEY",
          ),
        ),
      },
    );
    const timer = setTimeout(() => child.kill(), 165000);
    try {
      const reply = await new Response(child.stdout).text();
      if ((await child.exited) !== 0) throw Error();
      return reply;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await rmdir(cwd).catch(() => {});
  }
}
async function router(prompt: string) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(165000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.OPENROUTER_API_KEY,
    },
    body: JSON.stringify({
      model: process.env.PIKKA_ROUTER_MODEL,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 3000,
    }),
  });
  if (!res.ok) throw Error();
  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  return data.choices[0]?.message.content;
}
type Result = (id: string, reply: string, error?: boolean) => void;
export function limited(
  answer: (prompt: string) => Promise<string | undefined>,
  result: Result,
) {
  let used = 0;
  return async (id: string, prompt: string) => {
    if (used >= 8)
      return result(id, "Provider limit reached for this relay.", true);
    used++;
    try {
      const reply = await answer(prompt);
      if (typeof reply !== "string" || !reply.trim()) throw Error();
      result(id, reply);
    } catch {
      result(id, "Provider failed. Check host login and quota.", true);
    }
  };
}
export function providers(
  attach: (name: string, run: (id: string, prompt: string) => void) => unknown,
  result: Result,
) {
  if (process.env.PIKKA_MESH_CLAUDE === "1")
    attach("Relay · Claude", limited(claude, result));
  if (
    process.env.PIKKA_MESH_ROUTER === "1" &&
    process.env.OPENROUTER_API_KEY &&
    process.env.PIKKA_ROUTER_MODEL
  )
    attach("Relay · OpenRouter", limited(router, result));
}
