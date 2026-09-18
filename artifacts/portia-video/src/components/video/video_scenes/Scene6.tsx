import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function Scene6() {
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
                d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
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
          Mobile App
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
          Online and offline modes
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
          Parent access included
        </motion.p>

        {/* Decorative phone mockup */}
        <motion.div
          className="mt-[4vh] relative"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
        >
          <motion.div
            className="w-[20vw] h-[30vh] rounded-[2vw] bg-gradient-to-br from-[#040B1B] to-[#1D6CEF] p-[1vw] shadow-2xl"
            initial={{ y: 50, rotateY: -30 }}
            animate={
              phase >= 3
                ? { y: 0, rotateY: 0 }
                : { y: 50, rotateY: -30 }
            }
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            style={{ perspective: 1000 }}
          >
            <div className="w-full h-full rounded-[1.5vw] bg-[#F8FAFB] flex flex-col items-center justify-center gap-[2vh]">
              <div className="w-[50%] h-[1.5vh] bg-[#1D6CEF] rounded-full" />
              <div className="w-[70%] h-[1vh] bg-[#E8ECF0] rounded-full" />
              <div className="w-[60%] h-[1vh] bg-[#E8ECF0] rounded-full" />
              <div className="w-[12vw] h-[8vh] bg-gradient-to-br from-[#1D6CEF]/20 to-[#95C942]/20 rounded-xl mt-[2vh]" />
            </div>
          </motion.div>
        </motion.div>
      </div>
    </motion.div>
  );
}
