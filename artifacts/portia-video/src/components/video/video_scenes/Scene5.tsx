import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene5() {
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
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.05 }}
      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      className="absolute inset-0 flex items-center justify-center px-[10vw]"
    >
      <div className="w-full max-w-[80vw]">
        {/* Icon */}
        <motion.div
          className="mb-[3vh]"
          initial={{ scale: 0, rotate: 180 }}
          animate={
            phase >= 1 ? { scale: 1, rotate: 0 } : { scale: 0, rotate: 180 }
          }
          transition={{ duration: 0.5, type: "spring", stiffness: 300, damping: 20 }}
        >
          <div className="w-[8vw] h-[8vw] rounded-2xl bg-gradient-to-br from-[#95C942] to-[#1D6CEF] flex items-center justify-center">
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
          initial={{ opacity: 0, y: 30 }}
          animate={phase >= 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Electronic Medical Records
        </motion.h2>

        {/* Description 1 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80 mb-[1.5vh]"
          initial={{ opacity: 0, y: 20 }}
          animate={phase >= 3 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          AI-generated session summaries
        </motion.p>

        {/* Description 2 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80"
          initial={{ opacity: 0, y: 20 }}
          animate={phase >= 4 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Clinical notes in the cloud
        </motion.p>

        {/* Decorative document stack */}
        <motion.div
          className="mt-[4vh] relative h-[15vh]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
        >
          {[0, 1, 2].map((i) => (
            <motion.div
              key={i}
              className="absolute left-0 w-[35vw] h-[12vh] rounded-xl bg-white shadow-lg border-2 border-[#E8ECF0]"
              style={{
                top: `${i * 2}vh`,
                left: `${i * 2}vw`,
                zIndex: 3 - i,
              }}
              initial={{ opacity: 0, y: 50, rotate: 5 }}
              animate={
                phase >= 3
                  ? { opacity: 1, y: 0, rotate: 0 }
                  : { opacity: 0, y: 50, rotate: 5 }
              }
              transition={{
                duration: 0.5,
                delay: i * 0.15,
                ease: [0.16, 1, 0.3, 1],
              }}
            >
              <div className="p-[1.5vw]">
                <div className="h-[1vh] bg-[#1D6CEF] rounded-full w-[60%] mb-[1vh]" />
                <div className="h-[0.6vh] bg-[#E8ECF0] rounded-full w-[90%] mb-[0.5vh]" />
                <div className="h-[0.6vh] bg-[#E8ECF0] rounded-full w-[75%]" />
              </div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </motion.div>
  );
}
