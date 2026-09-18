import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene4() {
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
      initial={{ opacity: 0, x: -100 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 100 }}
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
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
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
          Scheduling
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
          Automates complex scheduling rules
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
          Authorization utilization tracking
        </motion.p>

        {/* Decorative calendar grid */}
        <motion.div
          className="mt-[4vh] grid grid-cols-7 gap-[0.8vw] w-[40vw]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
        >
          {Array.from({ length: 21 }).map((_, i) => (
            <motion.div
              key={i}
              className="aspect-square rounded-lg"
              style={{
                backgroundColor:
                  i % 5 === 0
                    ? "#1D6CEF"
                    : i % 7 === 0
                    ? "#95C942"
                    : "#E8ECF0",
              }}
              initial={{ scale: 0, opacity: 0 }}
              animate={
                phase >= 3
                  ? { scale: 1, opacity: 1 }
                  : { scale: 0, opacity: 0 }
              }
              transition={{
                duration: 0.3,
                delay: i * 0.03,
                type: "spring",
                stiffness: 400,
                damping: 25,
              }}
            />
          ))}
        </motion.div>
      </div>
    </motion.div>
  );
}
