import { useRef, useState } from "react";
import { FolderPlus, FolderOpen, X } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export function AddRepository({
  busy,
  add,
}: {
  busy: boolean;
  add: (path: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState("");
  const [error, report] = useState("");
  return (
    <>
      <button
        aria-label="Add repository"
        title="Add repository"
        disabled={busy}
        className="rounded-md p-2 text-zinc-300 hover:bg-white/10"
        onClick={() => dialog.current?.showModal()}
      >
        <FolderPlus size={16} />
      </button>
      <dialog
        ref={dialog}
        aria-label="Add repository"
        onClose={() => {
          report("");
          setPath("");
        }}
        className="w-[min(94vw,30rem)] rounded-xl border border-solid border-zinc-700 bg-zinc-900 p-6 text-zinc-100 backdrop:bg-black/70"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            report("");
            try {
              await add(path.trim());
              dialog.current?.close();
            } catch (e) {
              report(
                e instanceof Error
                  ? e.message
                  : "Could not add the repository.",
              );
            }
          }}
        >
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-lg font-semibold">Add repository</h2>
            <button
              type="button"
              aria-label="Cancel"
              onClick={() => dialog.current?.close()}
            >
              <X size={16} />
            </button>
          </div>
          <p className="my-4 text-sm leading-relaxed text-zinc-400">
            Choose a trusted Git checkout on this computer. Pikka will remember
            the folder and switch to its task board.
          </p>
          <label htmlFor="repo-path" className="text-xs">
            Repository path
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="repo-path"
              required
              value={path}
              placeholder="Absolute path to your checkout"
              onChange={(e) => setPath(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-solid border-white/15 bg-zinc-950 px-3 py-2 font-mono text-xs"
            />
            {isTauri() && (
              <button
                type="button"
                aria-label="Browse folders"
                className="rounded-md bg-white/10 p-3"
                onClick={async () => {
                  try {
                    const dir = await invoke<string | null>("pick_folder");
                    if (dir) setPath(dir);
                  } catch {
                    report("Paste the folder path to continue.");
                  }
                }}
              >
                <FolderOpen size={16} />
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-xs text-rose-300">
              {error}
            </p>
          )}
          <button
            disabled={!path.trim() || busy}
            className="mt-6 w-full justify-center rounded-md bg-orange-500 py-2 text-sm font-semibold text-black disabled:opacity-50"
          >
            Add and switch
          </button>
        </form>
      </dialog>
    </>
  );
}
