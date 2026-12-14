import { useEffect, useState } from "react";
import { diffLines } from "./diff";
import { patch, type Revision, type Patch } from "./session";

export function FileDiff({
  secret,
  name,
  snapshot,
  path,
  draft,
  edit,
  locked,
}: {
  secret: string;
  name: string;
  snapshot: Revision;
  path: string;
  draft?: string;
  edit: (text: string) => void;
  locked: boolean;
}) {
  const [content, show] = useState<Patch | string>("Loading diff…");
  useEffect(() => {
    let current = true;
    patch(secret, name, snapshot, path)
      .then((result) => {
        if (current) show(result);
      })
      .catch((e) => {
        if (current) show(e instanceof Error ? e.message : "Diff unavailable.");
      });
    return () => {
      current = false;
    };
  }, [secret, name, snapshot, path]);
  if (draft !== undefined)
    return (
      <>
        <p className="m-0 bg-zinc-900 px-4 py-2 text-xs text-zinc-300">
          Edit the final file and remove the conflict markers. Changes apply
          only to this merge.
        </p>
        <textarea
          aria-label="Resolved file"
          spellCheck={false}
          readOnly={locked}
          className="min-h-0 flex-1 resize-none border-0 bg-[#101012] p-4 font-mono text-xs leading-5 text-zinc-100"
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
      </>
    );
  if (
    typeof content === "string" ||
    (!content.text && content.editable === undefined)
  )
    return (
      <p role="status" className="p-4 text-zinc-400">
        {typeof content === "string"
          ? content
          : "No textual differences. Refresh to check for changes."}
      </p>
    );
  const lines = diffLines(content.text);
  const limit = 3000;
  return (
    <>
      {content.editable !== undefined && (
        <button
          disabled={locked}
          className="m-2 self-start rounded-md bg-orange-500/10 px-3 py-2 text-xs text-orange-300 disabled:opacity-50"
          onClick={() => edit(content.editable!)}
        >
          Edit merged file
        </button>
      )}
      <div
        tabIndex={0}
        aria-label="Unified diff"
        className="min-h-0 flex-1 overflow-auto bg-[#101012] font-mono text-xs leading-5"
      >
        {(content.truncated || lines.length > limit) && (
          <div className="sticky left-0 top-0 bg-amber-950 px-3 py-2 font-sans text-amber-100">
            Preview truncated. Inspect the full file locally before merging.
          </div>
        )}
        <div className="w-max min-w-full py-2">
          {lines.slice(0, limit).map(({ line, kind, left, right }, i) => (
            <div
              key={i}
              className={
                "flex whitespace-pre pr-5 " +
                (kind === "+"
                  ? "bg-emerald-500/10 text-emerald-200"
                  : kind === "-"
                    ? "bg-rose-500/10 text-rose-200"
                    : kind === "@"
                      ? "bg-sky-500/10 text-sky-300"
                      : kind === " "
                        ? "text-zinc-300"
                        : "text-zinc-500")
              }
            >
              <span
                aria-hidden
                className="w-12 shrink-0 select-none pr-2 text-right text-zinc-500"
              >
                {left}
              </span>
              <span
                aria-hidden
                className="mr-3 w-12 shrink-0 select-none border-0 border-r border-solid border-white/10 pr-2 text-right text-zinc-500"
              >
                {right}
              </span>
              {line}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
