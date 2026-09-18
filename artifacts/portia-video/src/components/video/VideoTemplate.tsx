import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useVideoPlayer } from "@/lib/video/hooks";
import { Scene1 } from "./video_scenes/Scene1";
import { Scene2 } from "./video_scenes/Scene2";
import { Scene4 } from "./video_scenes/Scene4";
import { Scene5 } from "./video_scenes/Scene5";
import { Scene6 } from "./video_scenes/Scene6";
import { Scene8 } from "./video_scenes/Scene8";
import { Scene9 } from "./video_scenes/Scene9";

export const SCENE_DURATIONS: Record<string, number> = {
  intro: 3500,
  dataTracking: 3800,
  scheduling: 3800,
  emr: 3800,
  mobile: 3800,
  curriculum: 3800,
  outro: 3500,
};

const SCENE_KEYS = Object.keys(SCENE_DURATIONS);

const SCENE_COMPONENTS: Record<string, React.ComponentType> = {
  intro: Scene1,
  dataTracking: Scene2,
  scheduling: Scene4,
  emr: Scene5,
  mobile: Scene6,
  curriculum: Scene8,
  outro: Scene9,
};

const SCENE_START_SEC: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let cumulativeMs = 0;
  for (const [key, ms] of Object.entries(SCENE_DURATIONS)) {
    out[key] = cumulativeMs / 1000;
    cumulativeMs += ms;
  }
  return out;
})();

const AUDIO_SEEK_EPSILON_SEC = 0.18;

export function VideoTemplate({
  durations = SCENE_DURATIONS,
  loop = true,
  muted = false,
  onSceneChange,
}: {
  durations?: Record<string, number>;
  loop?: boolean;
  muted?: boolean;
  onSceneChange?: (sceneKey: string) => void;
} = {}) {
  const { currentSceneKey } = useVideoPlayer({ durations, loop });
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    onSceneChange?.(currentSceneKey);
  }, [currentSceneKey, onSceneChange]);

  const baseSceneKey = currentSceneKey.replace(/_r[12]$/, "");
  const sceneIndex = SCENE_KEYS.indexOf(baseSceneKey);
  const SceneComponent = SCENE_COMPONENTS[baseSceneKey];

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.45;
    const targetTime = SCENE_START_SEC[baseSceneKey] ?? 0;
    if (Math.abs(audio.currentTime - targetTime) > AUDIO_SEEK_EPSILON_SEC) {
      audio.currentTime = targetTime;
    }
    audio.play().catch(() => {});
  }, [currentSceneKey, baseSceneKey, muted]);

  return (
    <>
      <div className="relative w-full h-screen overflow-hidden bg-[#040B1B]">
        {/* Noise texture */}
        <div className="noise" />

        {/* Persistent background gradient that shifts per scene */}
        <motion.div
          className="absolute inset-0"
          animate={{
            background:
              sceneIndex === 0 || sceneIndex === 8
                ? "radial-gradient(circle at 50% 50%, #1D3A7A 0%, #040B1B 100%)"
                : sceneIndex % 2 === 0
                ? "radial-gradient(circle at 30% 70%, #0B3D20 0%, #0B1E4A 100%)"
                : "radial-gradient(circle at 70% 30%, #0B1E4A 0%, #0B3D20 100%)",
            opacity: 1,
          }}
          transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
        />

        {/* Persistent floating accent circles */}
        <motion.div
          className="absolute w-[40vw] h-[40vw] rounded-full blur-3xl pointer-events-none"
          style={{ background: "#1D6CEF" }}
          animate={{
            x: sceneIndex % 3 === 0 ? "5vw" : sceneIndex % 3 === 1 ? "45vw" : "65vw",
            y: sceneIndex % 3 === 0 ? "15vh" : sceneIndex % 3 === 1 ? "55vh" : "5vh",
            scale: sceneIndex === 0 || sceneIndex === 8 ? 2 : 1,
            opacity: 0.12,
          }}
          transition={{ duration: 1.5, ease: [0.16, 1, 0.3, 1] }}
        />
        <motion.div
          className="absolute w-[30vw] h-[30vw] rounded-full blur-3xl pointer-events-none"
          style={{ background: "#95C942" }}
          animate={{
            x: sceneIndex % 3 === 0 ? "55vw" : sceneIndex % 3 === 1 ? "15vw" : "35vw",
            y: sceneIndex % 3 === 0 ? "45vh" : sceneIndex % 3 === 1 ? "15vh" : "55vh",
            scale: sceneIndex === 0 || sceneIndex === 8 ? 1.5 : 1,
            opacity: 0.1,
          }}
          transition={{ duration: 1.8, ease: [0.16, 1, 0.3, 1] }}
        />

        {/* Scene content */}
        <AnimatePresence mode="sync">
          {SceneComponent && <SceneComponent key={currentSceneKey} />}
        </AnimatePresence>
      </div>
      <audio
        ref={audioRef}
        src={`${import.meta.env.BASE_URL}audio/bg_music.mp3`}
        preload="auto"
        autoPlay
        muted={muted}
      />
    </>
  );
}

export default VideoTemplate;
