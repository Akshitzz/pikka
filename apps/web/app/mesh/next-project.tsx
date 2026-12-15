"use client";
import { useState } from "react";
import {
  ArrowUpRight,
  Check,
  Box,
  LockKeyhole,
  LoaderCircle,
} from "lucide-react";
export type Project = {
  host: string;
  repo: string;
  status: "ready" | "running" | "done" | "error";
  editable?: boolean;
  heading?: string;
  steps: string[];
  url?: string;
  sha?: string;
};
export function NextProject({
  project,
  send,
}: {
  project: Project;
  send: (data: object) => void;
}) {
  const [heading, setHeading] = useState("Pikka Works"),
    [brief, setBrief] = useState(
      "A demo of creating a website from my phone using Pikka.",
    );
  const { host, repo, status, steps, sha, url } = project;
  const input =
    "w-full rounded-lg bg-black/20 p-2.5 mt-1 text-base text-white border border-solid border-white/10";
  const valid = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,!?:-]{0,69}$/u.test(
    heading.trim(),
  );
  return (
    <section className="min-w-0 rounded-2xl bg-[#252422] ring-1 ring-white/10 p-4 grid gap-3">
      <div className="flex gap-2 items-center">
        <Box size={18} className="text-orange-300" />
        <strong>Next.js project</strong>
        <span className="ml-auto flex gap-1 items-center text-xs text-stone-300">
          <LockKeyhole size={13} /> Private
        </span>
      </div>
      <div className="font-mono text-xs text-stone-300">
        {host} → {repo}
      </div>
      {status === "ready" ? (
        <>
          <label>
            Homepage heading
            <input
              className={input}
              maxLength={70}
              value={heading}
              onChange={(e) => setHeading(e.target.value)}
            />
          </label>
          {!valid && (
            <small>
              Use a short heading starting with a letter or number. Avoid
              symbols and markup.
            </small>
          )}
          <label>
            Subtitle brief for Codex
            <textarea
              className={input + " font-sans resize-none"}
              rows={2}
              maxLength={500}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
            />
          </label>
          <small className="text-stone-400 leading-relaxed">
            Creates a new folder, installs dependencies, builds the site and
            pushes to a new private GitHub repository. Runs once.
          </small>
          <button
            disabled={!valid}
            className="rounded-xl px-4 py-3 justify-center font-medium bg-[#ff8656] text-black disabled:opacity-40"
            onClick={() =>
              send({
                type: "createNext",
                heading: heading.trim(),
                brief,
                repo,
                host,
              })
            }
          >
            Build and publish privately <ArrowUpRight size={16} />
          </button>
        </>
      ) : (
        <>
          <div className="font-medium text-lg">{project.heading}</div>
          {project.editable && status === "done" && sha && (
            <HeadingEditor key={sha} project={project} send={send} />
          )}
          {steps.map((step, index) => {
            const last = index === steps.length - 1;
            const stopped = status === "error" && index >= steps.length - 2;
            return (
              <div
                key={index}
                className={
                  "flex items-center gap-2 text-sm " +
                  (stopped
                    ? "text-red-300"
                    : last
                      ? "text-white"
                      : "text-stone-300")
                }
              >
                {stopped ? (
                  "!"
                ) : last && status === "running" ? (
                  <LoaderCircle
                    size={15}
                    className="animate-spin text-orange-300"
                  />
                ) : (
                  <Check size={15} className="text-emerald-400" />
                )}
                {step}
              </div>
            );
          })}
          {status === "done" && url === "https://github.com/" + repo && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-orange-300"
            >
              GitHub · {sha?.slice(0, 8)} <ArrowUpRight size={15} />
            </a>
          )}
        </>
      )}
    </section>
  );
}
function HeadingEditor({
  project,
  send,
}: {
  project: Project;
  send: (data: object) => void;
}) {
  const [input, setInput] = useState("");
  const request = input
    .trim()
    .match(
      /^(?:change|modify|update|set) (?:the )?(?:homepage )?heading (?:from (.+?) )?to (.+?)(?: and push(?: to github)?[.!]?)?$/i,
    );
  const unquote = (s: string) => s.replace(/^["“]|["”]$/g, "").trim();
  const heading = unquote(request?.[2] ?? input);
  const stale =
    request?.[1] &&
    unquote(request[1]).toLowerCase() !== project.heading?.toLowerCase();
  const valid =
    !stale &&
    heading !== project.heading &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,!?:-]{0,69}$/u.test(heading);
  return (
    <div className="grid gap-3">
      <label>
        New heading or instruction
        <textarea
          className="font-sans w-full mt-2 rounded-lg border border-solid border-white/15 bg-black/20 p-3 text-base text-white"
          maxLength={240}
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Change the heading to …"
        />
      </label>
      <small className="text-stone-300">
        {!input.trim()
          ? "Updates the homepage, page title and README on main."
          : stale
            ? "The old heading does not match the current page."
            : valid
              ? "New heading on main · " + heading
              : "Enter a different heading of up to 70 characters without markup."}
      </small>
      <button
        className="justify-center rounded-xl bg-[#ff8656] px-4 py-3 font-medium text-black disabled:opacity-40"
        disabled={!valid}
        onClick={() =>
          send({
            type: "updateNext",
            heading,
            repo: project.repo,
            host: project.host,
            base: project.sha,
          })
        }
      >
        Build and push to GitHub
        <ArrowUpRight size={16} />
      </button>
    </div>
  );
}
