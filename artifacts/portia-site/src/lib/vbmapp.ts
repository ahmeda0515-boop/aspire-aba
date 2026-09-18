export const VBMAPP_DOMAINS = [
  { id: "mand", label: "Mand" },
  { id: "tact", label: "Tact" },
  { id: "echoics", label: "Echoics" },
  { id: "listener", label: "Listener Responding" },
  { id: "vp_mts", label: "VP/MTS" },
  { id: "independent_play", label: "Independent Play" },
  { id: "social", label: "Social Behavior" },
  { id: "motor_imitation", label: "Motor Imitation" },
  { id: "vocal_imitation", label: "Vocal Imitation" },
  { id: "linguistics", label: "Linguistics" },
  { id: "group", label: "Group & Classroom" },
  { id: "sequencing", label: "Sequencing & Memory" },
  { id: "math", label: "Math" },
  { id: "reading", label: "Reading" },
  { id: "writing", label: "Writing" },
  { id: "lrffc", label: "LRFFC" },
] as const;

export type DomainId = typeof VBMAPP_DOMAINS[number]["id"];

export const EMPTY_SCORES = (): Record<string, { level1: number; level2: number; level3: number }> =>
  Object.fromEntries(VBMAPP_DOMAINS.map((d) => [d.id, { level1: 0, level2: 0, level3: 0 }]));

export const PROMPT_LEVELS = [
  { value: "full_physical", label: "Full Physical" },
  { value: "partial_physical", label: "Partial Physical" },
  { value: "gestural", label: "Gestural" },
  { value: "modeling", label: "Modeling" },
  { value: "verbal", label: "Verbal" },
  { value: "none", label: "Independent (None)" },
] as const;

export const PHASES = [
  { value: "acquisition", label: "Acquisition" },
  { value: "fluency", label: "Fluency" },
  { value: "maintenance", label: "Maintenance" },
  { value: "generalization", label: "Generalization" },
] as const;

export const PROGRAM_STATUSES = [
  { value: "active", label: "Active", color: "bg-emerald-100 text-emerald-800" },
  { value: "mastered", label: "Mastered", color: "bg-blue-100 text-blue-800" },
  { value: "on_hold", label: "On Hold", color: "bg-amber-100 text-amber-800" },
  { value: "discontinued", label: "Discontinued", color: "bg-slate-100 text-slate-600" },
] as const;
