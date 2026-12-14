import {
  useEffect,
  useState,
  type Dispatch as Setter,
  type SetStateAction,
} from "react";
import { File, Folder, TerminalSquare } from "lucide-react";
import { Pane } from "../workspace/pane";
import type { Session } from "../workspace/session";
import type { Peer } from "./connection";
import { button, input, light } from "./styles";

export type Target = { peer: Peer; path: string };
export type TargetsSetter = Setter<SetStateAction<Record<number, Target>>>;
type Directory = {
  path: string;
  parent: string | null;
  count: number;
  offset: number;
  entries: { name: string; path: string; dir: boolean; file: boolean }[];
};
type DocumentFile = {
  path: string;
  text: string | null;
  data: string | null;
  version: string;
};
const url = (peer: Peer) => peer.address.replace(/^http/, "ws") + "/v1/owner";
export function request<T>(peer: Peer, body: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url(peer));
    const fail = () => {
      reject(Error("Connection lost. Check the host before retrying."));
      socket.close();
    };
    const timer = setTimeout(fail, 45000);
    socket.onclose = () => {
      clearTimeout(timer);
      reject(Error("Disconnected. Check access and host state."));
    };
    socket.onopen = () => {
      socket.send(peer.token);
      socket.send(JSON.stringify(body));
    };
    socket.onmessage = (e) => {
      clearTimeout(timer);
      try {
        const data = JSON.parse(e.data);
        if (data.error) reject(Error(data.error));
        else resolve(data.value);
      } catch {
        reject(Error("Invalid host response."));
      }
      socket.close();
    };
  });
}

function download(file: DocumentFile) {
  const blob = new Blob([
    file.text ?? Uint8Array.from(atob(file.data!), (s) => s.charCodeAt(0)),
  ]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.path.split(/[\\/]/).pop() || "download";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function Owner({
  visible,
  peer,
  home,
  platform,
  machine,
  sessions,
  agents,
  setTargets,
  focus,
  compose,
}: {
  visible: boolean;
  peer: Peer;
  home: string;
  machine: string;
  platform?: string;
  sessions: Session[];
  agents: { id: string; state: string; progress: number | null }[];
  setTargets: TargetsSetter;
  focus?: { id: string };
  compose: () => void;
}) {
  const [path, setPath] = useState(home);
  const [folder, show] = useState<Directory>();
  const [file, open] = useState<DocumentFile>();
  const [draft, edit] = useState("");
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState(false);
  const [active, attach] = useState("");
  useEffect(() => {
    if (focus) {
      attach(focus.id);
      requestAnimationFrame(() =>
        document
          .getElementById("terminal-" + peer.id)
          ?.scrollIntoView({ block: "center" }),
      );
    }
  }, [focus, peer.id]);
  const session = sessions.find((s) => s.id === active);
  const cwd = folder?.path;
  const dirty = file?.text != null && draft !== file.text;
  useEffect(() => {
    if (!selected || !cwd) return;
    setTargets((old) => ({ ...old, [peer.id]: { peer, path: cwd } }));
    return () =>
      setTargets((old) => {
        const next = { ...old };
        delete next[peer.id];
        return next;
      });
  }, [peer, cwd, selected, setTargets]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    report("");
    try {
      await fn();
    } catch (e) {
      report(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function list(path: string, offset = 0) {
    const next = await request<Directory>(peer, {
      action: "list",
      path,
      offset,
    });
    setPath(next.path);
    show(next);
  }
  useEffect(() => {
    let live = true;
    if (home) {
      setBusy(true);
      request<Directory>(peer, { action: "list", path: home })
        .then((d) => {
          if (live) show(d);
        })
        .catch((e) => {
          if (live) report(String(e));
        })
        .finally(() => {
          if (live) setBusy(false);
        });
    }
    return () => {
      live = false;
    };
  }, [peer, home]);
  function navigate(p: string, offset = 0) {
    if (dirty && !confirm("Discard unsaved edits?")) return;
    void run(async () => {
      await list(p, offset);
      open(undefined);
      if (p !== cwd) select(false);
    });
  }
  function create(action: "create" | "mkdir", upload?: File) {
    const name =
      upload?.name ??
      prompt(action === "mkdir" ? "New folder name" : "New file name");
    if (
      !name ||
      !cwd ||
      !confirm("Create " + name + " on " + peer.address + " in " + cwd + "?")
    )
      return;
    void run(async () => {
      let data = "";
      if (upload) {
        if (upload.size > 4194304) throw Error("Upload limit is 4 MiB.");
        const bytes = new Uint8Array(await upload.arrayBuffer());
        for (let i = 0; i < bytes.length; i += 32768)
          data += String.fromCharCode(...bytes.subarray(i, i + 32768));
      }
      await request(peer, {
        action,
        path: cwd,
        name,
        data: btoa(data),
        confirm: true,
      });
      await list(cwd);
    });
  }
  function stop(s: Session) {
    if (confirm("Stop " + s.name + " on " + peer.address + "?"))
      void run(async () => {
        await request(peer, {
          action: "stop",
          name: s.name,
          id: s.id,
          confirm: true,
        });
        attach("");
      });
  }
  return (
    <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 text-sm">
      <div className="break-all text-xs text-zinc-400">
        <span className="text-orange-300">Owner · {platform}</span> · {machine}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          navigate(path);
        }}
      >
        <input
          aria-label="Absolute folder path"
          className={input + " flex-1 font-mono"}
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <button className={light} disabled={busy}>
          Go
        </button>
      </form>
      {error && (
        <div role="alert" className="break-words text-amber-300">
          {error}
        </div>
      )}
      <fieldset
        disabled={busy}
        className="m-0 grid min-w-0 gap-2 border-none p-0"
      >
        <div className="flex flex-wrap gap-1">
          <button className={light} onClick={() => navigate(home)}>
            Home
          </button>
          {folder?.parent && (
            <button className={light} onClick={() => navigate(folder.parent!)}>
              Up
            </button>
          )}
          {folder && (
            <>
              <button
                className={light}
                onClick={() => navigate(folder.path, folder.offset)}
              >
                Refresh
              </button>
              <button className={light} onClick={() => create("mkdir")}>
                + Folder
              </button>
              <button className={light} onClick={() => create("create")}>
                + File
              </button>
              <label className={light + " cursor-pointer"}>
                Upload
                <input
                  className="sr-only"
                  type="file"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) create("create", f);
                    e.target.value = "";
                  }}
                />
              </label>
            </>
          )}
        </div>
        {folder && (
          <>
            <span className="break-all font-mono text-xs text-zinc-400">
              {cwd} · {folder.count} items
            </span>
            <div
              key={cwd + ":" + folder.offset}
              className="max-h-56 overflow-auto rounded-lg bg-black/25"
            >
              {folder.entries.map((row) => (
                <button
                  key={row.path}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/10 disabled:opacity-40"
                  disabled={!row.dir && !row.file}
                  onClick={() => {
                    if (row.dir) return navigate(row.path);
                    if (dirty && !confirm("Discard unsaved edits?")) return;
                    void run(async () => {
                      const doc = await request<DocumentFile>(peer, {
                        action: "read",
                        path: row.path,
                      });
                      open(doc);
                      edit(doc.text ?? "");
                    });
                  }}
                >
                  {row.dir ? (
                    <Folder className="shrink-0 text-orange-300" size={16} />
                  ) : (
                    <File className="shrink-0" size={16} />
                  )}
                  <span className="break-all">{row.name}</span>
                </button>
              ))}
            </div>
            {folder.offset > 0 && (
              <button
                className={light}
                onClick={() => navigate(folder.path, folder.offset - 250)}
              >
                Previous
              </button>
            )}
            {folder.offset + 250 < folder.count && (
              <button
                className={light}
                onClick={() => navigate(folder.path, folder.offset + 250)}
              >
                Next
              </button>
            )}
            {file && (
              <>
                <span className="break-all font-mono text-xs">{file.path}</span>
                {file.text !== null && (
                  <textarea
                    className={input + " font-mono"}
                    aria-label="File contents"
                    spellCheck={false}
                    rows={9}
                    value={draft}
                    onChange={(e) => edit(e.target.value)}
                  />
                )}
                <div className="flex flex-wrap gap-1">
                  {dirty && (
                    <button
                      className={button}
                      onClick={() => {
                        if (
                          confirm(
                            "Save " + file.path + " on " + peer.address + "?",
                          )
                        )
                          void run(async () => {
                            const text = file.text?.includes("\r\n")
                              ? draft.replace(/\r?\n/g, "\r\n")
                              : draft;
                            const r = await request<{ version: string }>(peer, {
                              action: "save",
                              path: file.path,
                              version: file.version,
                              text,
                              confirm: true,
                            });
                            open({ ...file, text, version: r.version });
                            edit(text);
                          });
                      }}
                    >
                      Save
                    </button>
                  )}
                  <button className={light} onClick={() => download(file)}>
                    Download saved file
                  </button>
                  <button
                    className={light}
                    onClick={() => {
                      if (!dirty || confirm("Discard unsaved edits?"))
                        open(undefined);
                    }}
                  >
                    Close file
                  </button>
                </div>
              </>
            )}
            <label className="flex items-center gap-2 rounded-md bg-orange-400/10 p-3 text-orange-200">
              <input
                type="checkbox"
                checked={selected}
                onChange={(e) => select(e.target.checked)}
              />
              Use this folder for agent tasks
            </label>
            {selected && (
              <button className={light} onClick={() => compose()}>
                Go to agent task
              </button>
            )}
            <button
              className={light + " flex items-center justify-center gap-2"}
              onClick={() => {
                if (
                  confirm("Open shell on " + peer.address + " in " + cwd + "?")
                )
                  void run(async () => {
                    await request(peer, {
                      action: "launch",
                      path: cwd,
                      kind: "shell",
                      confirm: true,
                    });
                  });
              }}
            >
              <TerminalSquare size={16} />
              New shell here
            </button>
          </>
        )}
      </fieldset>
      <strong>Live sessions · {sessions.length}</strong>
      {sessions.map((s) => (
        <div key={s.id} className="flex items-center gap-2">
          <button
            className={light + " min-w-0 flex-1 break-all text-left"}
            onClick={() => attach(active === s.id ? "" : s.id)}
          >
            {active === s.id ? "Hide" : "Open"} · {s.name}
            <div className="mt-1 text-zinc-400">{s.cwd}</div>
            {agents
              .filter((a) => a.id === s.id)
              .map((a) => (
                <span className="text-orange-200" key={a.id}>
                  {a.state === "blocked" ? "Needs input" : a.state}{" "}
                  {a.progress != null ? a.progress + "%" : ""}
                </span>
              ))}
          </button>
          <button className={light} disabled={busy} onClick={() => stop(s)}>
            Stop
          </button>
        </div>
      ))}
      {visible && session && (
        <div
          id={"terminal-" + peer.id}
          className="grid h-[min(60dvh,30rem)] min-w-0 grid-cols-[minmax(0,1fr)]"
        >
          <Pane
            key={session.id}
            ownerUrl={url(peer)}
            session={session}
            secret={peer.token}
            name={session.name}
            active
            focusRequest={0}
            paired={false}
            focus={() => {}}
            expand={() => {}}
            rename={() => {}}
            stop={() => stop(session)}
            onExit={() => attach("")}
          />
        </div>
      )}
    </div>
  );
}
