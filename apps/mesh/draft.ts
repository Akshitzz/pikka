// Static project snapshots are data only. Never run or render model output.
export type Snapshot = Record<string, string>;
const names = ["index.html", "style.css", "app.js", "README.md"];
export function projectPrompt(files: Snapshot, prompt: string) {
  return (
    "Build a small static site. Return ONLY JSON with keys summary (short string) and files (object of changed filenames to complete text). Allowed files: " +
    names.join(", ") +
    ". Keep total files under 2400 UTF-8 bytes. Do not use external dependencies. Current files: " +
    JSON.stringify(files) +
    "\nRequest: " +
    prompt
  );
}
export function revise(before: Snapshot, reply: string) {
  const value = JSON.parse(
    reply
      .trim()
      .replace(/^\x60{3}(?:json)?\s*/i, "")
      .replace(/\x60{3}$/, ""),
  );
  if (
    !value?.files ||
    typeof value.files !== "object" ||
    Array.isArray(value.files) ||
    typeof value.summary !== "string"
  )
    throw Error("Expected a project");
  const changed = Object.keys(value.files);
  if (
    !changed.length ||
    changed.some(
      (name) =>
        !names.includes(name) ||
        typeof value.files[name] !== "string" ||
        value.files[name].includes("\0"),
    )
  )
    throw Error("Invalid files");
  const files: Snapshot = { ...before, ...value.files };
  if (
    !files["index.html"]?.trim() ||
    Buffer.byteLength(JSON.stringify(files)) > 2800
  )
    throw Error("Project too large or missing index.html");
  return {
    files,
    summary: value.summary.slice(0, 500) + "\nUpdated " + changed.join(", "),
  };
}
