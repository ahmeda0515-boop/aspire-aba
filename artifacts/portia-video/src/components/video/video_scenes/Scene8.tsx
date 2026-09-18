import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene8() {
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
                d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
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
          Curriculum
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
          Built-in curriculum library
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
          Image library included
        </motion.p>

        {/* Decorative grid of cards */}
        <motion.div
          className="mt-[4vh] grid grid-cols-4 gap-[1.5vw] w-[50vw]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
        >
          {Array.from({ length: 8 }).map((_, i) => (
            <motion.div
              key={i}
              className="aspect-square rounded-xl bg-gradient-to-br from-[#1D6CEF]/20 to-[#95C942]/20 border-2 border-[#E8ECF0]"
              initial={{ scale: 0, rotate: -10 }}
              animate={
                phase >= 3
                  ? { scale: 1, rotate: 0 }
                  : { scale: 0, rotate: -10 }
              }
              transition={{
                duration: 0.4,
                delay: i * 0.05,
                type: "spring",
                stiffness: 300,
                damping: 20,
              }}
            />
          ))}
        </motion.div>
      </div>
    </motion.div>
  );
}
