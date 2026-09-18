import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene2() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 200),
      setTimeout(() => setPhase(2), 600),
      setTimeout(() => setPhase(3), 1200),
      setTimeout(() => setPhase(4), 1800),
    ];
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, x: 100 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -100 }}
      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      className="absolute inset-0 flex items-center justify-center px-[10vw]"
    >
      <div className="w-full max-w-[80vw]">
        {/* Icon */}
        <motion.div
          className="mb-[3vh]"
          initial={{ scale: 0, rotate: -180 }}
          animate={
            phase >= 1
              ? { scale: 1, rotate: 0 }
              : { scale: 0, rotate: -180 }
          }
          transition={{ duration: 0.5, type: "spring", stiffness: 300, damping: 20 }}
        >
          <div className="w-[8vw] h-[8vw] rounded-2xl bg-gradient-to-br from-[#1D6CEF] to-[#95C942] flex items-center justify-center">
            <svg
              className="w-[5vw] h-[5vw] text-white"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
          </div>
        </motion.div>

        {/* Title */}
        <motion.h2
          className="text-[5vw] font-bold text-[#040B1B] leading-tight mb-[2vh]"
          initial={{ opacity: 0, x: -30 }}
          animate={
            phase >= 2 ? { opacity: 1, x: 0 } : { opacity: 0, x: -30 }
          }
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Data Tracking
        </motion.h2>

        {/* Description 1 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80 mb-[1.5vh]"
          initial={{ opacity: 0, x: -20 }}
          animate={
            phase >= 3 ? { opacity: 1, x: 0 } : { opacity: 0, x: -20 }
          }
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Easy digital forms, no paper
        </motion.p>

        {/* Description 2 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80"
          initial={{ opacity: 0, x: -20 }}
          animate={
            phase >= 4 ? { opacity: 1, x: 0 } : { opacity: 0, x: -20 }
          }
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Real-time data and graphs
        </motion.p>

        {/* Decorative graph lines */}
        <motion.div
          className="mt-[4vh] relative h-[15vh]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
          transition={{ duration: 0.6 }}
        >
          <svg className="w-full h-full" viewBox="0 0 400 100">
            <motion.polyline
              points="0,80 50,60 100,70 150,40 200,50 250,30 300,20 350,35 400,25"
              fill="none"
              stroke="url(#gradient)"
              strokeWidth="3"
              initial={{ pathLength: 0 }}
              animate={phase >= 3 ? { pathLength: 1 } : { pathLength: 0 }}
              transition={{ duration: 1.2, ease: "easeOut" }}
            />
            <defs>
              <linearGradient id="gradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#1D6CEF" />
                <stop offset="100%" stopColor="#95C942" />
              </linearGradient>
            </defs>
          </svg>
        </motion.div>
      </div>
    </motion.div>
  );
}
