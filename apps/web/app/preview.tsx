"use client";
import { useEffect, useState } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "framer-motion";
import {
  GitBranch,
  Terminal,
  Files,
  FolderClosed,
  Monitor,
  Play,
  Pause,
  RotateCcw,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { agents } from "./samples";

const tour = [
  { agent: 0, diff: false, caption: "Claude Code is adding sign-in." },
  { agent: 1, diff: false, caption: "Codex needs a decision." },
  { agent: 2, diff: false, caption: "OpenCode finished its tests." },
  { agent: 2, diff: true, caption: "Check the final diff before merging." },
];
export function Preview() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const reduce = useReducedMotion();
  const [guided, setGuided] = useState(false);
  const [finished, setFinished] = useState(false);
  const progress = useMotionValue(0);
  const [selected, select] = useState(0);
  const [diff, setDiff] = useState(false);
  const agent = agents[selected]!;
  function jump(index: number) {
    setStep(index);
    setGuided(true);
    setFinished(false);
    select(tour[index]!.agent);
    setDiff(tour[index]!.diff);
    progress.set(0);
  }
  function manual() {
    setPlaying(false);
    setGuided(false);
    setFinished(false);
  }
  useEffect(() => {
    if (!playing) return;
    const timer = animate(progress, 1, {
      duration: 4 * (1 - progress.get()),
      ease: "linear",
      onComplete: () => {
        if (step === tour.length - 1) {
          setFinished(true);
          setPlaying(false);
        } else jump(step + 1);
      },
    });
    return () => timer.stop();
  }, [step, playing, progress]);
  return (
    <motion.section
      initial={{ y: 18 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.65, ease: "easeOut" }}
      className="window"
      id="demo"
      aria-label="Interactive workspace demo"
    >
      <div className="bar">
        <div className="lights">
          <i />
          <i />
          <i />
        </div>
        <span>
          <FolderClosed size={15} /> pikka <em>/</em> dashboard
        </span>
        <small>DEMO</small>
      </div>
      <div className="panes">
        <aside>
          <small>
            AGENTS <b>3</b>
          </small>
          {agents.map(({ name, icon: Icon, color, status }, i) => (
            <button
              key={name}
              aria-pressed={selected === i}
              onClick={() => {
                manual();
                select(i);
              }}
            >
              <Icon size={21} color={color} />
              <span>
                {name}
                <span className="state">
                  <i data-i={i} />
                  {status}
                </span>
              </span>
            </button>
          ))}
        </aside>
        <div className="editor">
          <div className="tabs">
            <button
              aria-pressed={!diff}
              onClick={() => {
                manual();
                setDiff(false);
              }}
            >
              {!diff && (
                <motion.i className="active-line" layoutId="editor-underline" />
              )}
              <Terminal size={16} />
              Terminal
            </button>
            <button
              aria-pressed={diff}
              onClick={() => {
                manual();
                setDiff(true);
              }}
            >
              {diff && (
                <motion.i className="active-line" layoutId="editor-underline" />
              )}
              <Files size={15} />
              Changes
            </button>
            <span>
              <GitBranch size={14} />
              {agent.branch}
            </span>
          </div>
          <div aria-live={playing ? "off" : "polite"}>
            <motion.div
              key={agent.name + String(diff)}
              className="output"
              initial={{ opacity: 0.4, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
            >
              {diff ? (
                <>
                  <div>{agent.file}</div>
                  <br />
                  <div className="removed">- {agent.before}</div>
                  <div className="added">+ {agent.after}</div>
                </>
              ) : (
                <>
                  <strong>
                    <agent.icon color={agent.color} size={22} />
                    {agent.name}
                  </strong>
                  <p>
                    <b>❯</b> {agent.task}
                  </p>
                  <div>
                    <b>●</b> {agent.note}
                  </div>
                  <div className="edit">
                    <b>●</b> Edit({agent.file})
                  </div>
                  <div className="last">{agent.last}</div>
                </>
              )}
            </motion.div>
          </div>
        </div>
      </div>
      <div className="bottom">
        <span>
          <Monitor size={14} /> Local machine
        </span>
        <span>Sample session · {agent.branch}</span>
      </div>
      <div className="tour">
        <button
          className="tour-main"
          onClick={() => {
            if (!guided || finished) jump(0);
            setPlaying(!playing);
          }}
        >
          {playing ? (
            <Pause size={14} fill="currentColor" />
          ) : finished ? (
            <RotateCcw size={15} />
          ) : (
            <Play size={14} fill="currentColor" />
          )}
          {playing
            ? "Pause"
            : finished
              ? "Replay"
              : guided
                ? "Resume"
                : "Play tour"}
        </button>
        <span>
          {guided
            ? tour[step]!.caption
            : "Choose an agent or take the 16-second tour."}
        </span>
        <div className="tour-steps">
          <button
            aria-label="Previous demo step"
            onClick={() =>
              jump(
                guided
                  ? (step + tour.length - 1) % tour.length
                  : tour.length - 1,
              )
            }
          >
            <ChevronLeft size={17} />
          </button>
          {tour.map((entry, i) => (
            <button
              key={entry.caption}
              aria-label={entry.caption}
              aria-pressed={guided && step === i}
              onClick={() => {
                if (!guided || step !== i || finished) jump(i);
              }}
            >
              <i />
            </button>
          ))}
          <button
            aria-label="Next demo step"
            onClick={() => jump(guided ? (step + 1) % tour.length : 0)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
        {guided && !finished && !reduce && (
          <motion.div className="timer" style={{ scaleX: progress }} />
        )}
      </div>
    </motion.section>
  );
}
