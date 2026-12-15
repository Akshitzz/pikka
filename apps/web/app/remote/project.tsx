import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Code2,
  FolderOpen,
  LoaderCircle,
  Square,
} from "lucide-react";
import type { Frame } from "./connection";
import { input, light } from "./styles";

export function ProjectChat({
  frame,
  send,
  focus,
  visible,
  pending,
}: {
  frame: Frame;
  send: (req: object) => void;
  focus?: { id: string };
  visible: boolean;
  pending: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [provider, choose] = useState("Codex");
  const history = useRef<HTMLDivElement>(null);
  const latest = frame.agents.at(-1);
  const busy = latest?.live || pending;
  useEffect(() => {
    const node = history.current;
    if (!visible || !node) return;
    const target =
      focus && node.querySelector('[data-turn="' + focus.id + '"]');
    if (target) target.scrollIntoView({ block: "nearest" });
    else node.scrollTop = node.scrollHeight;
  }, [frame, visible, focus]);
  useEffect(() => {
    if (latest?.id) setDraft("");
  }, [latest?.id]);
  return (
    <div className="mt-3 grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
        <FolderOpen size={15} className="text-orange-300" />
        <strong className="break-all text-stone-100">{frame.project}</strong> ·
        Windows <span className="ml-auto">{frame.agents.length}/24</span>
      </div>
      <div
        ref={history}
        aria-live="polite"
        className="max-h-[42dvh] min-h-24 overflow-y-auto overscroll-contain rounded-xl bg-black/20 px-3 py-2"
      >
        {!latest && (
          <div className="py-5 text-center">
            <div className="mb-2 font-serif text-2xl">
              What should we build?
            </div>
            <p className="mx-auto my-0 max-w-sm text-xs leading-5 text-stone-400">
              Ask for a small website, script or project edit. JavaScript and
              JSON syntax is checked before saving.
            </p>
          </div>
        )}
        {frame.agents.map((t) => (
          <article
            data-turn={t.id}
            key={t.id}
            className="mb-5 mt-2 grid min-w-0 gap-3 text-sm leading-relaxed"
          >
            <div className="ml-auto max-w-[94%] whitespace-pre-wrap rounded-xl bg-white/10 px-3 py-2 [overflow-wrap:anywhere]">
              {t.task}
            </div>
            <div className="flex items-center gap-2 font-semibold">
              <Code2 size={16} className="text-orange-300" />
              {t.app}
            </div>
            <details open={t.live} className="text-xs text-stone-400">
              <summary className="cursor-pointer">
                {t.live ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <Check size={14} />
                )}
                {t.live
                  ? t.steps?.at(-1)
                  : t.state === "done"
                    ? "Activity"
                    : "Stopped"}
              </summary>
              {t.steps?.map((s, i) => (
                <div
                  key={i}
                  className="ml-2 border-0 border-l border-solid border-white/15 py-1 pl-3"
                >
                  {s}
                </div>
              ))}
            </details>
            {t.state === "blocked" && (
              <div className="rounded-lg bg-orange-300/10 p-3 text-orange-200">
                <strong>Review on Windows</strong>
                <p className="my-1 text-xs">
                  Check the proposed changes in the Pikka review console. Type
                  the confirmation shown there to save.
                </p>
                {t.changed?.map((k) => (
                  <div className="break-all font-mono text-xs" key={k}>
                    {k}
                    {t.checked?.includes(k) ? " · syntax passed" : ""}
                  </div>
                ))}
              </div>
            )}
            {t.reply && (
              <div
                className={
                  "whitespace-pre-wrap [overflow-wrap:anywhere] " +
                  (t.state === "error" ? "text-amber-200" : "text-stone-100")
                }
              >
                {t.reply}
              </div>
            )}
            {t.state === "done" && (
              <div className="grid gap-1">
                {t.changed?.length ? (
                  t.changed.map((path) => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-emerald-300/5 px-2 py-1 text-xs"
                      key={path}
                    >
                      <code className="break-all text-emerald-200">{path}</code>
                      <span className="text-emerald-300">
                        {t.checked?.includes(path)
                          ? "Syntax passed · saved"
                          : "Saved"}
                      </span>
                    </div>
                  ))
                ) : (
                  <span className="text-xs text-stone-400">
                    No files changed
                  </span>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !draft.trim()) return;
          send({
            action: "edit",
            provider,
            prompt: draft.trim(),
            confirm: true,
          });
        }}
      >
        <textarea
          aria-label="Project message"
          rows={3}
          className={input + " text-base"}
          value={draft}
          placeholder={
            latest ? "Ask for a follow-up change…" : "Describe your project…"
          }
          maxLength={4000}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="flex items-center justify-between gap-2">
          <select
            className={input + " py-2"}
            aria-label="Coding provider"
            value={provider}
            onChange={(e) => choose(e.target.value)}
          >
            {["Codex", "Claude", "OpenRouter"].map((p) => (
              <option key={p} disabled={!frame.providers?.includes(p)}>
                {p}
              </option>
            ))}
          </select>
          {latest?.live ? (
            <button
              type="button"
              className={light}
              onClick={() => send({ action: "cancel", id: latest.id })}
            >
              <Square size={12} />
              Stop
            </button>
          ) : (
            <button
              className="rounded-lg bg-[#ef986e] px-3 py-2 text-sm font-semibold text-black disabled:opacity-40"
              disabled={
                busy ||
                !draft.trim() ||
                frame.agents.length >= 24 ||
                new TextEncoder().encode(draft.trim()).length > 4000
              }
            >
              Send
              <ArrowUp size={16} />
            </button>
          )}
        </div>
        <div className="text-xs leading-5 text-stone-400">
          Send shares project source and recent chat with {provider}. Approve
          saves to {frame.project} on Windows. Keep secrets out of this folder.{" "}
          {new TextEncoder().encode(draft.trim()).length > 4000 &&
            "Shorten to 4,000 bytes."}
        </div>
      </form>
    </div>
  );
}
