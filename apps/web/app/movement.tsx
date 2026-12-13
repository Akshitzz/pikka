"use client";
import {
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import type { ReactNode } from "react";

export function MotionPage({ children }: { children: ReactNode }) {
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </MotionConfig>
  );
}

export function Rise({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={{ y: 22, opacity: 0.65 }}
      whileInView={{ y: 0, opacity: 1 }}
      viewport={{ once: true, margin: "0px 0px -5% 0px" }}
      transition={{ duration: 0.55 }}
    >
      {children}
    </motion.div>
  );
}

export function Daylight({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const sun = useTransform(scrollY, [0, 600], [0, -48]);
  const birds = useTransform(scrollY, [0, 600], [0, 28]);
  return (
    <div className="landscape" aria-hidden="true">
      <motion.div className="sun-position" style={{ y: reduce ? 0 : sun }}>
        <motion.svg
          className="sun"
          viewBox="403 24 34 34"
          shapeRendering="crispEdges"
          initial={{ y: 32 }}
          animate={{ y: 0 }}
          transition={{ duration: 1.15 }}
        >
          <path
            fill="#ff8546"
            d="M415 24h10v1h4v2h3v2h2v3h2v4h1v10h-1v4h-2v3h-2v2h-3v2h-4v1h-10v-1h-4v-2h-3v-2h-2v-3h-2v-4h-1V36h1v-4h2v-3h2v-2h3v-2h4Z"
          />
        </motion.svg>
      </motion.div>
      <motion.svg
        className="flock"
        style={{ x: reduce ? 0 : birds }}
        viewBox="0 0 28 13"
        shapeRendering="crispEdges"
      >
        <motion.path
          initial={{ x: -5, y: 2 }}
          animate={{ x: 0, y: 0 }}
          transition={{ duration: 2.2 }}
          fill="#a24a2e"
          d="M0 6h2v1h2V6h2v1H4v1H2V7H0zm16-5h2v1h2V1h2v1h-2v1h-2V2h-2zm-4 9h2v1h2v-1h2v1h-2v1h-2v-1h-2z"
        />
      </motion.svg>
      {children}
    </div>
  );
}
