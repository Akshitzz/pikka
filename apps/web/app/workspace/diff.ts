export function diffLines(text: string) {
  let before = 0,
    after = 0,
    inHunk = false;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      inHunk = true;
      before = Number(hunk[1]);
      after = Number(hunk[2]);
    }
    const kind =
      inHunk && ["+", "-", " "].includes(line[0] ?? "")
        ? line[0]
        : hunk
          ? "@"
          : "";
    return {
      kind,
      line,
      left: kind === "-" || kind === " " ? before++ : null,
      right: kind === "+" || kind === " " ? after++ : null,
    };
  });
}
