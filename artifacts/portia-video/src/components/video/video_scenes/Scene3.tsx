import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene3() {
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
                d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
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
          Simple Billing
        </motion.h2>

        {/* Description 1 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80 mb-[1.5vh]"
          initial={{ opacity: 0, y: 20 }}
          animate={phase >= 3 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          No manual code entry, codes preloaded
        </motion.p>

        {/* Description 2 */}
        <motion.p
          className="text-[2vw] text-[#040B1B]/80"
          initial={{ opacity: 0, y: 20 }}
          animate={phase >= 4 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        >
          Automates complex billing rules
        </motion.p>

        {/* Decorative checkmarks */}
        <motion.div
          className="mt-[4vh] flex gap-[3vw]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
        >
          {[0, 1, 2].map((i) => (
            <motion.div
              key={i}
              className="w-[4vw] h-[4vw] rounded-full bg-[#95C942] flex items-center justify-center"
              initial={{ scale: 0, rotate: -90 }}
              animate={
                phase >= 3 ? { scale: 1, rotate: 0 } : { scale: 0, rotate: -90 }
              }
              transition={{
                duration: 0.4,
                delay: i * 0.15,
                type: "spring",
                stiffness: 400,
                damping: 25,
              }}
            >
              <svg
                className="w-[2.5vw] h-[2.5vw] text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={3}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </motion.div>
  );
}
