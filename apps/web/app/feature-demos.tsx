"use client";
import { useState } from "react";
import { motion } from "framer-motion";
import {
  GitBranch,
  SquareTerminal,
  Check,
  X,
  RotateCcw,
  ChevronRight,
  Clock3,
  FileCode2,
  Laptop,
  CircleCheck,
  GitCommitHorizontal,
  FlaskConical,
  FolderGit2,
  Copy,
} from "lucide-react";
import { agents } from "./samples";

export function Worktrees() {
  const [index, choose] = useState(0);
  const current = agents[index]!;
  return (
    <div className="stagelet trees">
      <div className="tree-ui">
        <div className="trunk">
          <FolderGit2 size={20} /> dashboard <span>main</span>
        </div>
        <div className="branches">
          {agents.map(({ icon: Icon, name, branch, color }, i) => (
            <button
              key={branch}
              aria-pressed={i === index}
              onClick={() => choose(i)}
            >
              <Icon
                aria-hidden
                size={20}
                color={i === 2 ? "#373330" : i === 1 ? "#316daa" : color}
              />
              {name}
              <code>
                <GitBranch size={13} />
                {branch}
              </code>
              {i === index && (
                <motion.i layoutId="branch-indicator" className="selection" />
              )}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="branch-file">
          <motion.div
            key={index}
            initial={{ y: 5, opacity: 0.35 }}
            animate={{ y: 0, opacity: 1 }}
          >
            <FileCode2 size={15} /> {current.file} <b>+1</b>
            <em>−1</em>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export function Phone() {
  const [answer, respond] = useState<"approved" | "declined" | null>(null);
  const [diff, toggle] = useState(false);
  return (
    <div className="stagelet remote">
      <div className="radio" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <motion.i
            key={i}
            initial={{ scale: 0.85 }}
            whileInView={{ scale: 1 }}
            viewport={{ once: true }}
            transition={{ delay: i * 0.1, duration: 0.7 }}
          />
        ))}
      </div>
      <motion.div
        className="phone"
        initial={{ y: 45 }}
        whileInView={{ y: 0 }}
        viewport={{ once: true }}
        transition={{ type: "spring", stiffness: 130, damping: 20 }}
      >
        <div className="speaker" />
        <div className="source">
          <Laptop size={16} /> Home server <span>now</span>
        </div>
        <div className="ask" aria-live="polite">
          <div className="sender">
            <SquareTerminal size={18} /> Codex
          </div>
          {answer ? (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <h3>
                {answer === "approved"
                  ? "Shortcut approved"
                  : "Change declined"}
              </h3>
              <p>
                {answer === "approved"
                  ? "Codex can now update the search shortcut and run tests."
                  : "The existing command menu keeps its shortcut. No edits applied."}
              </p>
              <button
                className="again"
                onClick={() => {
                  respond(null);
                  toggle(false);
                }}
              >
                <RotateCcw size={14} /> Try again
              </button>
            </motion.div>
          ) : (
            <>
              <h3>Replace ⌘K?</h3>
              {diff ? (
                <motion.div
                  className="phone-code"
                  initial={{ x: 6, opacity: 0.3 }}
                  animate={{ x: 0, opacity: 1 }}
                >
                  <code>dialog.tsx</code>
                  <br />
                  <del>− openMenu()</del>
                  <br />
                  <ins>+ openSearch()</ins>
                </motion.div>
              ) : (
                <p>
                  This shortcut opens the command menu. Use it for search
                  instead?
                </p>
              )}
              <button
                className="show-diff"
                aria-expanded={diff}
                onClick={() => toggle(!diff)}
              >
                {diff ? "Back to request" : "View changes"}
                <ChevronRight size={14} />
              </button>
              <div className="decision">
                <button onClick={() => respond("declined")}>
                  <X size={14} />
                  Decline
                </button>
                <button onClick={() => respond("approved")}>
                  <Check size={14} />
                  Approve
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}

const history = [
  {
    time: "10:02",
    title: "Task started",
    icon: GitCommitHorizontal,
    detail: "Follow the system color scheme on first visit.",
  },
  {
    time: "10:04",
    title: "Updated theme.ts",
    icon: FileCode2,
    detail: 'Set defaultTheme to "system" and kept saved preferences.',
  },
  {
    time: "10:05",
    title: "Ran theme tests",
    icon: FlaskConical,
    detail: "12 tests passed, including dark mode on first load.",
  },
  {
    time: "10:06",
    title: "Ready for review",
    icon: CircleCheck,
    detail: "One file changed on fix/theme. The branch is ready to review.",
  },
];

export function Timeline() {
  const [step, seek] = useState(2);
  return (
    <div className="stagelet history">
      <div className="log">
        <div className="log-head">
          <Clock3 size={16} />
          Session history <span>fix/theme</span>
        </div>
        <div className="rail">
          <motion.i
            animate={{ height: (step * 100) / (history.length - 1) + "%" }}
          />
        </div>
        {history.map(({ time, title, icon: Icon }, i) => (
          <button
            key={title}
            aria-pressed={i === step}
            onClick={() => seek(i)}
            data-past={step >= i}
          >
            <Icon size={17} />
            {title}
            <time>{time}</time>
          </button>
        ))}
        <div aria-live="polite" className="log-detail">
          <motion.div
            key={step}
            initial={{ opacity: 0.25, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {history[step]!.detail}
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export function Clone() {
  const command = "git clone https://github.com/Akshitzz/pikka.git";
  const [status, setStatus] = useState("Copy clone command");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("Copied");
    } catch {
      setStatus("Select the text to copy manually");
    }
  }
  return (
    <div className="clone">
      <code>{command}</code>
      <button onClick={copy} aria-label="Copy clone command" title={status}>
        {status === "Copied" ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span role="status">{status === "Copy clone command" ? "" : status}</span>
    </div>
  );
}
