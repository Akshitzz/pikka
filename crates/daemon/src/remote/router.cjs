// Executed with node -e. Only the request body arrives on stdin.
const fs = require("node:fs");
(async () => {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(150000),
    headers: {
      Authorization: "Bearer " + process.env.OPENROUTER_API_KEY,
      "Content-Type": "application/json",
    },
    body: fs.readFileSync(0, "utf8"),
  });
  if (!response.ok) throw Error("OpenRouter request failed");
  const result = await response.json();
  process.stdout.write(result.choices[0].message.content);
})().catch(() => { process.exitCode = 1; });
