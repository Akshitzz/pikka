"use client";

import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Laptop,
  TerminalSquare,
  LockKeyhole,
} from "lucide-react";
import { statusSchema } from "@pikka/protocol";
import { Desk } from "./desk";
import { LockedMonitor, type LockedWatch } from "./locked-monitor";
import { host, manage, type Snapshot } from "./session";

type Status = "Checking" | "Offline" | "Online" | "Incompatible";

function useDaemon() {
  const [status, setStatus] = useState<Status>("Checking");
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const res = await fetch("http://" + host + "/v1/status", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(2500),
          ]),
        });
        const valid =
          res.ok && statusSchema.safeParse(await res.json()).success;
        if (!controller.signal.aborted)
          setStatus(valid ? "Online" : "Incompatible");
      } catch {
        if (!controller.signal.aborted) setStatus("Offline");
      }
    }
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return status;
}

export default function Workspace() {
  const status = useDaemon();

  const [connected, setConnected] = useState<{
    key: string;
    start: Snapshot;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (isTauri())
      void invoke<boolean>("embedded")
        .then(setDesktop)
        .catch(() => setNotice("Unable to contact the desktop host."));
  }, []);
  const [watch, setWatch] = useState<LockedWatch>();
  const lock = useCallback((message: string, background?: LockedWatch) => {
    setWatch(background);
    setConnected(null);
    setNotice(message);
  }, []);
  const [busy, setBusy] = useState(false);
  async function connect(key: string) {
    setBusy(true);
    setNotice("");
    try {
      const start = await manage(key, { action: "list" });
      setWatch(undefined);
      setConnected({ key, start });
    } catch (e) {
      setNotice(
        e instanceof TypeError
          ? "Cannot reach the session API. Restart bun run daemon to load the update."
          : e instanceof Error
            ? e.message
            : "Connection failed",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex h-dvh flex-col bg-[#101012] text-stone-100 text-sm">
      <header className="flex h-16 shrink-0 items-center justify-between border-0 border-b border-solid border-white/10 px-5 md:px-8">
        <div className="flex items-center gap-3">
          <a
            href="/"
            aria-label="Back to Pikka"
            className="rounded-md bg-orange-500 p-2 text-black hover:bg-orange-400"
          >
            <ArrowLeft size={16} />
          </a>
          <strong className="text-xl font-semibold tracking-tight">
            Pikka
          </strong>
          <span className="hidden text-zinc-500 sm:inline">/</span>
          <span className="hidden items-center gap-2 text-zinc-300 sm:flex">
            <Laptop size={16} />
            Local machine
          </span>
        </div>
        <span
          role="status"
          className="flex items-center gap-2 text-xs text-zinc-300"
        >
          <i
            className={
              status === "Online"
                ? "size-2 rounded-full bg-emerald-400"
                : "size-2 rounded-full bg-amber-400"
            }
          />
          Daemon · {status}
        </span>
      </header>
      {connected ? (
        <Desk secret={connected.key} start={connected.start} lock={lock} />
      ) : (
        <section className="m-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-solid border-white/10 bg-[#141416] sm:m-6">
          <div className="flex h-12 shrink-0 items-center justify-between border-0 border-b border-solid border-white/10 bg-zinc-900 px-4">
            <span className="flex h-full items-center gap-2 border-0 border-b-2 border-solid border-orange-500 font-mono text-xs">
              <TerminalSquare size={16} />
              Sessions
            </span>
          </div>
          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0 grid overflow-auto bg-[#141416] px-6 py-8">
              <div className="m-auto w-full max-w-sm">
                <LockKeyhole className="text-orange-400" size={28} />
                <h1 className="mb-2 mt-5 text-3xl font-semibold tracking-tight">
                  Local workspace
                </h1>
                {desktop ? (
                  <>
                    <p className="mb-5 mt-0 leading-relaxed text-zinc-400">
                      Confirm access on this computer to open your terminals and
                      tasks. Closing this window keeps Pikka running in the
                      system tray.
                    </p>
                    <button
                      disabled={busy || status !== "Online"}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-orange-500 font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await connect(await invoke<string>("unlock_desktop"));
                        } catch (e) {
                          setNotice(String(e));
                          setBusy(false);
                        }
                      }}
                    >
                      {busy ? "Connecting…" : "Unlock on this computer"}{" "}
                      <ArrowRight size={16} />
                    </button>
                  </>
                ) : (
                  <>
                    <p className="mb-5 mt-0 leading-relaxed text-zinc-400">
                      Run{" "}
                      <code className="text-orange-300">bun run daemon</code> in
                      your Pikka directory. Paste the private key it prints to
                      manage your terminal sessions.
                    </p>
                    <form
                      method="post"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const input = e.currentTarget.elements.namedItem(
                          "key",
                        ) as HTMLInputElement;
                        const key = input.value.trim();
                        input.value = "";
                        if (key) void connect(key);
                      }}
                    >
                      <label
                        htmlFor="key"
                        className="mb-2 block text-xs text-zinc-300"
                      >
                        Workspace key
                      </label>
                      <div className="flex items-center gap-3 rounded-lg border border-solid border-white/15 bg-zinc-900 px-3 focus-within:border-orange-400">
                        <KeyRound size={15} className="text-zinc-400" />
                        <input
                          name="key"
                          id="key"
                          type="password"
                          required
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="Paste key"
                          disabled={busy}
                          className="h-11 min-w-0 flex-1 border-0 bg-transparent text-base text-white outline-none"
                        />
                      </div>
                      <button
                        disabled={busy || status !== "Online"}
                        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-orange-500 font-semibold text-black hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {busy
                          ? "Connecting…"
                          : status === "Offline"
                            ? "Waiting for daemon…"
                            : "Unlock workspace"}
                        <ArrowRight size={16} />
                      </button>
                    </form>
                  </>
                )}
                {watch && (
                  <LockedMonitor
                    watch={watch}
                    stop={() => setWatch(undefined)}
                  />
                )}
                <p
                  role="status"
                  className="mt-4 text-xs leading-relaxed text-zinc-400"
                >
                  {notice ||
                    (status === "Incompatible"
                      ? "Incompatible daemon. Restart with the current version."
                      : desktop
                        ? "Local desktop session · No workspace key required."
                        : "This key grants shell access. Keep it private.")}
                </p>
              </div>
            </div>
          </div>
          <div className="flex justify-between px-4 py-3 font-mono text-xs text-zinc-400">
            <span>herdr-core</span>
            <span>{host}</span>
          </div>
        </section>
      )}
    </main>
  );
}
