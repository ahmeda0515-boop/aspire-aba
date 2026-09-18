import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import portiaLogo from "@assets/portia-logo.png";

export function Scene9() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300),
      setTimeout(() => setPhase(2), 900),
      setTimeout(() => setPhase(3), 1800),
    ];
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 1.1 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      className="absolute inset-0 flex flex-col items-center justify-center px-[10vw]"
    >
      {/* Logo */}
      <motion.img
        src={portiaLogo}
        alt="Aspire ABA Software"
        className="w-[25vw] max-w-[350px] mb-[2vh]"
        initial={{ scale: 0.8, opacity: 0, y: 20 }}
        animate={
          phase >= 1
            ? { scale: 1, opacity: 1, y: 0 }
            : { scale: 0.8, opacity: 0, y: 20 }
        }
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      />

      {/* Tagline */}
      <motion.h2
        className="text-[3.5vw] font-bold text-[#040B1B] text-center leading-tight mb-[1vh]"
        initial={{ opacity: 0, y: 20 }}
        animate={
          phase >= 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }
        }
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        Software That Works
      </motion.h2>

      {/* Subline */}
      <motion.p
        className="text-[1.6vw] text-[#040B1B]/70 text-center"
        initial={{ opacity: 0, y: 20 }}
        animate={
          phase >= 3 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }
        }
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        For clinics that care about therapy first
      </motion.p>

      {/* Accent circles */}
      <motion.div
        className="absolute bottom-[12vh] flex gap-[2vw]"
        initial={{ opacity: 0 }}
        animate={phase >= 2 ? { opacity: 1 } : { opacity: 0 }}
      >
        {[0, 1, 2].map((i) => (
          <motion.div
            key={i}
            className="w-[1.5vw] h-[1.5vw] rounded-full"
            style={{
              backgroundColor: i === 1 ? "#95C942" : "#1D6CEF",
            }}
            initial={{ scale: 0 }}
            animate={phase >= 2 ? { scale: 1 } : { scale: 0 }}
            transition={{
              duration: 0.4,
              delay: i * 0.1,
              type: "spring",
              stiffness: 400,
              damping: 20,
            }}
          />
        ))}
      </motion.div>
    </motion.div>
  );
}
