"use client";
import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { RefreshCw, Pencil, Minimize2, Trash2 } from "lucide-react";
import { host, type Session } from "./session";
import "@xterm/xterm/css/xterm.css";

export function Pane({
  ownerUrl,
  session,
  secret,
  name,
  active,
  focusRequest,
  paired,
  focus,
  expand,
  rename,
  stop,
  onExit,
}: {
  ownerUrl?: string;
  session: Session;
  secret: string;
  name: string;
  active: boolean;
  focusRequest: number;
  paired: boolean;
  focus: () => void;
  expand: () => void;
  rename: () => void;
  stop: () => void;
  onExit: () => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal | null>(null);
  const keyboard = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState("Connecting…");
  const [attempt, retry] = useState(0);
  const [online, setOnline] = useState(false);
  const focused = useRef(active);
  const exit = useRef(onExit);
  useEffect(() => {
    exit.current = onExit;
  }, [onExit]);
  useEffect(() => {
    focused.current = active;
    if (active) instance.current?.focus();
  }, [active, focusRequest]);
  useEffect(() => {
    const node = mount.current!;
    let disposed = false;
    let socket: WebSocket | undefined;
    let observer: ResizeObserver | undefined;
    let ready = false;
    let error = "";
    setOnline(false);
    setStatus("Connecting…");
    const timer = setTimeout(() => {
      error = "Connection timed out";
      socket?.close();
      if (!disposed) setStatus(error);
    }, 20000);
    async function attach() {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (disposed || error) return;
      const term = new Terminal({
        fontFamily: '"IBM Plex Mono", Consolas, monospace',
        fontSize: 14,
        lineHeight: 1.25,
        cursorBlink: true,
        scrollback: 3000,
        theme: {
          background: "#141416",
          foreground: "#efece8",
          cursor: "#ff8546",
          selectionBackground: "#695044",
        },
      });
      instance.current = term;
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(node);
      fit.fit();
      const ws = new WebSocket(
        ownerUrl ??
          "ws://" + host + "/v1/terminal/" + encodeURIComponent(session.name),
      );
      socket = ws;
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        ws.send(secret);
        if (ownerUrl)
          ws.send(
            JSON.stringify({
              action: "attach",
              name: session.name,
              id: session.id,
            }),
          );
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (disposed) return;
        setOnline(false);
        setStatus(error || "Disconnected");
        if (ready) exit.current();
      };
      ws.onmessage = ({ data }) => {
        if (disposed) return;
        if (typeof data !== "string") {
          term.write(new Uint8Array(data));
          return;
        }
        if (data !== "ready") {
          error = data;
          ws.close();
          return;
        }
        ready = true;
        keyboard.current = ws;
        clearTimeout(timer);
        setOnline(true);
        let last = "";
        const resize = () => {
          if (
            ws.readyState !== WebSocket.OPEN ||
            !node.clientWidth ||
            !node.clientHeight
          )
            return;
          fit.fit();
          const size = JSON.stringify([term.cols, term.rows]);
          if (last !== size) {
            ws.send(size);
            last = size;
            setStatus(term.cols + " × " + term.rows);
          }
        };
        observer = new ResizeObserver(resize);
        observer.observe(node);
        resize();
        if (focused.current) term.focus();
      };
      const encoder = new TextEncoder();
      term.onData((text) => {
        if (!ready || ws.readyState !== WebSocket.OPEN) return;
        const bytes = encoder.encode(text);
        for (let i = 0; i < bytes.length; i += 32768)
          ws.send(bytes.subarray(i, i + 32768));
      });
    }
    attach().catch(() => {
      clearTimeout(timer);
      if (!disposed) setStatus("Could not open terminal");
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer?.disconnect();
      socket?.close();
      keyboard.current = null;
      instance.current?.dispose();
      instance.current = null;
    };
  }, [session.name, session.id, secret, attempt, ownerUrl]);
  const tool =
    "flex size-8 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-white/10 hover:text-white";
  return (
    <section
      onPointerDown={focus}
      onFocus={focus}
      className={
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-solid bg-[#141416] " +
        (active ? "border-orange-400/60" : "border-white/10")
      }
    >
      <div className="flex h-11 shrink-0 items-center gap-1 bg-zinc-900 px-2">
        <i
          className={
            "mx-1 size-2 shrink-0 rounded-full " +
            (online ? "bg-emerald-400" : "bg-amber-400")
          }
        />
        <button
          title={session.cwd}
          onClick={() => instance.current?.focus()}
          className="block min-w-0 flex-1 truncate text-left text-xs font-medium"
        >
          {name}
        </button>
        <span
          title={session.branch || session.cwd}
          className={
            "max-w-[40%] truncate font-mono text-xs " +
            (session.branch ? "text-emerald-300" : "text-amber-300")
          }
        >
          {session.branch || "Shared"}
        </span>
        {online && (
          <span className="hidden px-2 font-mono text-xs text-zinc-500 xl:block">
            {status}
          </span>
        )}
        {!ownerUrl && (
          <button
            title="Rename tab"
            aria-label={"Rename " + name}
            className={tool}
            onClick={rename}
          >
            <Pencil size={14} />
          </button>
        )}
        {paired && (
          <button
            title="Show only this pane"
            aria-label={"Expand " + name}
            className={tool}
            onClick={expand}
          >
            <Minimize2 size={15} />
          </button>
        )}
        <button
          title="Stop session"
          aria-label={"Stop " + name}
          className={tool + " hover:text-red-400"}
          onClick={stop}
        >
          <Trash2 size={15} />
        </button>
      </div>
      {ownerUrl && online && (
        <div className="flex shrink-0 gap-1 overflow-x-auto bg-zinc-900 px-2 pb-2">
          {[
            ["Esc", "\x1b"],
            ["Tab", "\t"],
            ["Ctrl C", "\x03"],
            ["↑", "\x1b[A"],
            ["↓", "\x1b[B"],
            ["←", "\x1b[D"],
            ["→", "\x1b[C"],
            ["Enter", "\r"],
          ].map(([label, key]) => (
            <button
              key={label}
              className="shrink-0 rounded bg-white/10 px-3 py-2 text-xs"
              onClick={() => {
                if (keyboard.current?.readyState === WebSocket.OPEN)
                  keyboard.current.send(new TextEncoder().encode(key));
                instance.current?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={mount}
          aria-label={name + " terminal"}
          className="absolute inset-2"
        />
        {!online && (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#141416] p-4 text-center text-zinc-400"
          >
            {status}
            {status !== "Connecting…" && (
              <button
                onClick={() => retry((a) => a + 1)}
                className="rounded-md bg-white/10 px-3 py-2 text-white"
              >
                <RefreshCw size={14} /> Reconnect
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
