import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import portiaLogo from "@assets/portia-logo.png";

export function Scene1() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300),
      setTimeout(() => setPhase(2), 900),
      setTimeout(() => setPhase(3), 1500),
    ];
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ duration: 0.5 }}
      className="absolute inset-0 flex flex-col items-center justify-center px-[10vw]"
    >
      {/* Logo */}
      <motion.img
        src={portiaLogo}
        alt="Aspire ABA Software"
        className="w-[30vw] max-w-[400px] mb-[3vh]"
        initial={{ scale: 0.5, opacity: 0, y: 30 }}
        animate={
          phase >= 1
            ? { scale: 1, opacity: 1, y: 0 }
            : { scale: 0.5, opacity: 0, y: 30 }
        }
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      />

      {/* Tagline */}
      <motion.h1
        className="text-[4vw] font-bold text-[#040B1B] text-center leading-tight mb-[2vh]"
        initial={{ opacity: 0, y: 20 }}
        animate={
          phase >= 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }
        }
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        Therapy-First ABA Software
      </motion.h1>

      {/* Subline */}
      <motion.p
        className="text-[1.8vw] text-[#040B1B]/70 text-center max-w-[50vw]"
        initial={{ opacity: 0, y: 20 }}
        animate={
          phase >= 3 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }
        }
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        Built by behavior analysts, for behavior analysts
      </motion.p>

      {/* Accent line */}
      <motion.div
        className="absolute bottom-[10vh] left-[20vw] right-[20vw] h-[3px] bg-gradient-to-r from-[#1D6CEF] via-[#95C942] to-[#1D6CEF]"
        initial={{ scaleX: 0 }}
        animate={phase >= 2 ? { scaleX: 1 } : { scaleX: 0 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      />
    </motion.div>
  );
}
