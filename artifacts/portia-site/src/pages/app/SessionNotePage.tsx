import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, authorizedFetch, type Learner, type SessionNote, type Program, type Appointment } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import {
  Save, Loader2, BookOpen, CheckSquare, Square,
  Sparkles, ChevronDown, ChevronUp, ClipboardList, Receipt, PenLine, Trash2, BadgeCheck,
} from "lucide-react";
import { format } from "date-fns";

interface Props {
  learnerId: string;
  noteId?: string;
}

/* ─── Billing code definitions ──────────────────────────────────── */
type BillingCode = {
  code: string;
  label: string;
  detail: string;
  hasLevels?: boolean;   // shows L1 / L2 sub-check when selected
  noteType: "97153" | "97155" | "97156" | "generic";
};

const BILLING_CODES: BillingCode[] = [
  {
    code: "97153",
    label: "Adaptive Behavior Treatment by Protocol",
    detail: "Direct 1:1 ABA therapy delivered by BT / RBT, BCBA-designed protocol",
    hasLevels: true,
    noteType: "97153",
  },
  {
    code: "97155",
    label: "Observation and Direction",
    detail: "Clinical observation and direction of a session — select your level below to confirm scope",
    hasLevels: true,
    noteType: "97155",
  },
  {
    code: "97156",
    label: "Family Adaptive Behavior Treatment Guidance",
    detail: "Caregiver / family training session, BCBA-directed",
    noteType: "97156",
  },
  {
    code: "H0046",
    label: "Travel",
    detail: "Travel time to/from client home or community setting",
    noteType: "generic",
  },
  {
    code: "T1024",
    label: "Coordinated Care Conference",
    detail: "Care coordination meeting with providers, school staff, or other stakeholders",
    noteType: "generic",
  },
];

/* ─── Code-specific question sets ──────────────────────────────── */
type QField =
  | { id: string; label: string; type: "select"; options: string[] }
  | { id: string; label: string; type: "text"; placeholder: string }
  | { id: string; label: string; type: "yesno-detail"; detailPlaceholder: string };

/** 97153 — BT / RBT direct therapy */
const QUESTIONS_97153: QField[] = [
  { id: "mood", label: "Learner's mood and affect at session start", type: "select",
    options: ["Calm / Happy", "Neutral / Cooperative", "Slightly Dysregulated", "Dysregulated / Agitated", "Variable throughout"] },
  { id: "engagement", label: "Overall engagement with program activities", type: "select",
    options: ["Highly engaged", "Mostly engaged", "Moderately engaged", "Minimally engaged", "Refused most activities"] },
  { id: "prompting", label: "Predominant prompting level required", type: "select",
    options: ["Independent (0% prompting)", "Gestural prompts", "Indirect verbal prompts",
      "Direct verbal prompts", "Model prompts", "Partial physical prompts",
      "Full physical prompts", "Variable across programs"] },
  { id: "reinforcers", label: "Reinforcers effective during this session",
    type: "text", placeholder: "e.g. iPad, verbal praise, preferred snack, token board…" },
  { id: "skill_response", label: "Learner's response to skill programs",
    type: "text", placeholder: "Describe performance, correct responses, errors, trends observed…" },
  { id: "problem_behavior", label: "Problem behaviors observed?", type: "yesno-detail",
    detailPlaceholder: "Describe behavior, approximate frequency, intensity, antecedents, and how it was addressed per BIP…" },
  { id: "data_trend", label: "Notable data trends or mastery progress",
    type: "text", placeholder: "Any programs trending toward mastery or showing regression?…" },
  { id: "caregiver", label: "Caregiver contact during or after session?", type: "yesno-detail",
    detailPlaceholder: "What was communicated to the caregiver?…" },
  { id: "next_focus", label: "Priority focus / notes for next session",
    type: "text", placeholder: "What should the next BT continue, avoid, or prioritize?…" },
];

/** 97155 — BCBA direct therapy + protocol modification */
const QUESTIONS_97155: QField[] = [
  { id: "mood", label: "Learner's mood and affect at session start", type: "select",
    options: ["Calm / Engaged", "Neutral / Cooperative", "Slightly Dysregulated", "Dysregulated", "Variable"] },
  { id: "session_focus", label: "Primary purpose of this BCBA session", type: "select",
    options: ["Direct therapy — skill building", "Direct therapy — behavior reduction",
      "Protocol modification / program updates", "Crisis intervention / intensive support",
      "Data review and treatment planning", "Combination of the above"] },
  { id: "protocol_mod", label: "Protocol modifications made this session?", type: "yesno-detail",
    detailPlaceholder: "Describe the modification, clinical rationale, and which programs were affected…" },
  { id: "clinical_rationale", label: "Clinical rationale for treatment decisions",
    type: "text", placeholder: "Data-driven reasons for any changes to goals, criteria, or interventions…" },
  { id: "behavior_obs", label: "Behavior observations and intervention effectiveness",
    type: "text", placeholder: "Describe any significant behavior incidents, function, and whether interventions were effective…" },
  { id: "data_review", label: "Data review findings",
    type: "text", placeholder: "Summary of data trends reviewed — mastery, regression, areas needing attention…" },
  { id: "staff_guidance", label: "Guidance or training provided to BT / RBT staff?", type: "yesno-detail",
    detailPlaceholder: "What was communicated or modeled for the BT team?…" },
  { id: "caregiver", label: "Caregiver consultation this session?", type: "yesno-detail",
    detailPlaceholder: "What was discussed and any recommendations given to the caregiver…" },
  { id: "next_focus", label: "Next clinical steps / priorities",
    type: "text", placeholder: "Follow-up items, reassessment needs, upcoming program changes…" },
];

/** 97156 — Family / caregiver training */
const QUESTIONS_97156: QField[] = [
  { id: "caregiver_present", label: "Who participated in training today?",
    type: "text", placeholder: "e.g. Mother, Father, Grandmother, foster parent, school aide…" },
  { id: "skills_trained", label: "Skills / strategies trained this session",
    type: "text", placeholder: "Describe the ABA strategies, procedures, or concepts taught today…" },
  { id: "caregiver_demo", label: "Caregiver demonstration of trained skills", type: "select",
    options: ["Demonstrated independently with fidelity", "Demonstrated with minor coaching",
      "Required significant coaching", "Was not able to demonstrate — will retry next session",
      "Skill was introduced only — demo scheduled for next session"] },
  { id: "barriers", label: "Barriers to implementation at home / community?", type: "yesno-detail",
    detailPlaceholder: "Describe barriers identified (time, environment, consistency, understanding) and how they were addressed…" },
  { id: "generalization", label: "Generalization strategies discussed",
    type: "text", placeholder: "How will caregiver apply these strategies across settings, routines, or people?…" },
  { id: "caregiver_questions", label: "Caregiver questions or concerns raised?", type: "yesno-detail",
    detailPlaceholder: "What did the caregiver ask about or express concern over, and how was it addressed?…" },
  { id: "home_plan", label: "Home / community programming plan",
    type: "text", placeholder: "Specific activities, targets, or strategies the caregiver will implement before next session…" },
  { id: "next_focus", label: "Next training session goals",
    type: "text", placeholder: "What skill or strategy will be the focus of the next caregiver training session?…" },
];

/** Generic / multi-code fallback */
const QUESTIONS_GENERIC: QField[] = [
  { id: "mood", label: "Learner's overall mood / affect", type: "select",
    options: ["Happy / Calm", "Neutral / Cooperative", "Slightly Dysregulated", "Dysregulated / Agitated", "Variable"] },
  { id: "engagement", label: "Level of engagement with session activities", type: "select",
    options: ["Highly engaged", "Mostly engaged", "Moderately engaged", "Minimally engaged", "Refused activities"] },
  { id: "prompting", label: "Primary prompting level needed", type: "select",
    options: ["Independent (no prompts)", "Gestural prompts only", "Verbal prompts",
      "Model prompts", "Partial physical prompts", "Full physical prompts", "Variable across programs"] },
  { id: "reinforcers", label: "Effective reinforcers used",
    type: "text", placeholder: "e.g. iPad time, sticker chart, verbal praise, snack breaks…" },
  { id: "problem_behavior", label: "Were there any problem behaviors?", type: "yesno-detail",
    detailPlaceholder: "Describe the behavior, frequency, intensity, and how it was managed…" },
  { id: "progress", label: "Notable progress or skill acquisition",
    type: "text", placeholder: "Describe any breakthroughs, new responses, or data trends…" },
  { id: "caregiver", label: "Caregiver / parent communication", type: "yesno-detail",
    detailPlaceholder: "Summarize what was discussed with the caregiver…" },
  { id: "next_focus", label: "Priority focus for next session",
    type: "text", placeholder: "What should the next therapist prioritize or continue?…" },
];

/* ─── Signature pad component ───────────────────────────────────── */
function SignaturePad({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const initialised = useRef(false);

  // Render existing signature into canvas on first mount
  useEffect(() => {
    if (value && canvasRef.current && !initialised.current) {
      initialised.current = true;
      const img = new Image();
      img.onload = () => {
        const ctx = canvasRef.current?.getContext("2d");
        if (ctx) ctx.drawImage(img, 0, 0);
      };
      img.src = value;
    }
  }, [value]);

  const getXY = (e: { clientX: number; clientY: number }, canvas: HTMLCanvasElement) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top)  * (canvas.height / r.height),
    };
  };

  const startStroke = (x: number, y: number) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const addPoint = (x: number, y: number) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1e293b";
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const endStroke = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (canvasRef.current) onChange(canvasRef.current.toDataURL("image/png"));
  };

  const handleClear = () => {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    onChange(null);
  };

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        width={800}
        height={180}
        className="w-full border-2 border-dashed border-border rounded-xl bg-slate-50 cursor-crosshair touch-none"
        style={{ height: 140 }}
        onMouseDown={(e) => { if (canvasRef.current) { const p = getXY(e.nativeEvent, canvasRef.current); startStroke(p.x, p.y); } }}
        onMouseMove={(e) => { if (canvasRef.current) { const p = getXY(e.nativeEvent, canvasRef.current); addPoint(p.x, p.y); } }}
        onMouseUp={endStroke}
        onMouseLeave={endStroke}
        onTouchStart={(e) => { e.preventDefault(); if (canvasRef.current) { const p = getXY(e.touches[0], canvasRef.current); startStroke(p.x, p.y); } }}
        onTouchMove={(e) => { e.preventDefault(); if (canvasRef.current) { const p = getXY(e.touches[0], canvasRef.current); addPoint(p.x, p.y); } }}
        onTouchEnd={endStroke}
      />
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground italic">Sign above using your mouse or finger</p>
        {value && (
          <button
            type="button"
            onClick={handleClear}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive transition-colors"
          >
            <Trash2 className="w-3 h-3" /> Clear
          </button>
        )}
      </div>
    </div>
  );
}

function getActiveQuestions(codes: string[]): { questions: QField[]; noteType: string; label: string } {
  if (codes.includes("97153"))
    return { questions: QUESTIONS_97153, noteType: "97153", label: "97153 — BT Direct Therapy Note" };
  if (codes.includes("97155"))
    return { questions: QUESTIONS_97155, noteType: "97155", label: "97155 — BCBA Protocol Modification Note" };
  if (codes.includes("97156"))
    return { questions: QUESTIONS_97156, noteType: "97156", label: "97156 — Caregiver Training Note" };
  return { questions: QUESTIONS_GENERIC, noteType: "generic", label: "General Session Note" };
}

/* ─── Component ─────────────────────────────────────────────────── */
export default function SessionNotePage({ learnerId, noteId }: Props) {
  const lid = parseInt(learnerId, 10);
  const nid = noteId ? parseInt(noteId, 10) : null;
  const isNew = nid === null;
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const canManagePrograms = user?.role === "admin" || user?.role === "bcba";

  const [learner, setLearner] = useState<Learner | null>(null);
  const [note, setNote] = useState<SessionNote | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = new Date().toISOString().split("T")[0];
  const [form, setForm] = useState({ sessionDate: today, durationMinutes: "", content: "", targetsAddressed: "", nextSteps: "" });
  const [selectedProgramIds, setSelectedProgramIds] = useState<number[]>([]);
  const [programData, setProgramData] = useState<Record<number, { correct: string; incorrect: string; prompted: string; notes: string }>>({});
  const [selectedBillingCodes, setSelectedBillingCodes] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [appointmentId, setAppointmentId] = useState<number | null>(null);

  // Questionnaire state — reset when note type changes
  const [questionnaire, setQuestionnaire] = useState<Record<string, string>>({});
  const [yesNoState, setYesNoState] = useState<Record<string, boolean>>({});
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [questionnaireOpen, setQuestionnaireOpen] = useState(true);

  /* ─── Derived active questions based on billing codes ─── */
  const { questions: activeQuestions, noteType, label: noteTypeLabel } = useMemo(
    () => getActiveQuestions(selectedBillingCodes),
    [selectedBillingCodes]
  );

  const load = useCallback(() => {
    const calls: [Promise<{ learner: Learner }>, Promise<{ note: SessionNote }> | null, Promise<{ programs: Program[] }>] = [
      api.learners.get(lid),
      !isNew && nid ? api.notes.get(lid, nid) : null,
      api.programs.list(lid),
    ];
    Promise.all(calls)
      .then(([l, n, p]) => {
        setLearner(l.learner);
        setPrograms((p?.programs ?? []).filter((pr) => pr.status === "active"));
        if (n) {
          setNote(n.note);
          setForm({
            sessionDate: n.note.sessionDate,
            durationMinutes: n.note.durationMinutes?.toString() ?? "",
            content: n.note.content,
            targetsAddressed: n.note.targetsAddressed ?? "",
            nextSteps: n.note.nextSteps ?? "",
          });
          setSelectedProgramIds(n.note.programIds ?? []);
           setProgramData({});
          setSelectedBillingCodes(n.note.billingCodes ?? []);
          setSignature(n.note.signature ?? null);
          setAppointmentId(n.note.appointmentId ?? null);
        }
      })
      .catch(() => navigate(`/app/learners/${lid}`))
      .finally(() => setLoading(false));
  }, [lid, nid, isNew, navigate]);

  useEffect(() => { load(); }, [load]);

  // Appointment choices are restricted to this learner and the selected
  // session date. The server performs the authoritative provider/tenant check.
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.sessionDate)) return;
    const day = new Date(`${form.sessionDate}T00:00:00.000Z`);
    const from = new Date(day);
    from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(day);
    to.setUTCDate(to.getUTCDate() + 2);
    api.learners.appointments(lid, { from: from.toISOString(), to: to.toISOString() })
      .then(({ appointments: available }) => {
        setAppointments(available.filter((item) => item.status !== "cancelled"));
      })
      .catch(() => setAppointments([]));
  }, [lid, form.sessionDate]);

  /* ─── Billing code toggles ─── */
  const toggleBillingCode = (code: string) => {
    setSelectedBillingCodes((prev) => {
      if (prev.includes(code)) {
        // also remove any level sub-codes for this code
        return prev.filter((c) => c !== code && c !== `${code}-L1` && c !== `${code}-L2`);
      }
      return [...prev, code];
    });
    // reset questionnaire answers when primary note type changes
    setQuestionnaire({});
    setYesNoState({});
  };

  const toggleLevel = (baseCode: string, level: "L1" | "L2") => {
    const key = `${baseCode}-${level}`;
    const other = `${baseCode}-${level === "L1" ? "L2" : "L1"}`;
    setSelectedBillingCodes((prev) =>
      prev.includes(key)
        ? prev.filter((c) => c !== key)
        : [...prev.filter((c) => c !== other), key]   // only one level at a time
    );
  };

  const toggleProgram = (id: number) =>
    setSelectedProgramIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  const updateProgramData = (id: number, field: "correct" | "incorrect" | "prompted" | "notes", value: string) =>
    setProgramData((prev) => {
      const current = prev[id] ?? { correct: "", incorrect: "", prompted: "", notes: "" };
      return { ...prev, [id]: { ...current, [field]: value } };
    });

  const setQ = (id: string, value: string) =>
    setQuestionnaire((prev) => ({ ...prev, [id]: value }));

  const setYN = (id: string, val: boolean) => {
    setYesNoState((prev) => ({ ...prev, [id]: val }));
    if (!val) setQuestionnaire((prev) => ({ ...prev, [`${id}_detail`]: "" }));
  };

  /* ─── AI Generate ─── */
  const handleGenerate = async () => {
    setGenerating(true);
    setAiError(null);
    try {
      const selectedPrograms = programs.filter((p) => selectedProgramIds.includes(p.id));

      const qPayload: Record<string, string> = {};
      for (const q of activeQuestions) {
        if (q.type === "yesno-detail") {
          const yn = yesNoState[q.id];
          if (yn !== undefined) {
            qPayload[q.label] = yn ? "Yes" : "No";
            const detail = questionnaire[`${q.id}_detail`];
            if (yn && detail?.trim()) qPayload[`${q.label} (details)`] = detail.trim();
          }
        } else {
          const val = questionnaire[q.id];
          if (val?.trim()) qPayload[q.label] = val.trim();
        }
      }

      const res = await authorizedFetch("/api/ai/generate-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learnerName: learner?.name ?? "Learner",
          sessionDate: form.sessionDate,
          noteType,
          programs: selectedPrograms.map((p) => ({
            name: p.name,
            domain: p.domain ?? undefined,
            promptLevel: p.promptLevel ?? undefined,
          })),
          questionnaire: qPayload,
          billingCodes: selectedBillingCodes,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
      }
      const { note: generated } = await res.json() as { note: string };

      const targetsList = selectedPrograms.map((p) => p.name).join(", ");
      const nextStepsVal = questionnaire["next_focus"] ?? "";

      setForm((f) => ({
        ...f,
        content: generated,
        targetsAddressed: targetsList || f.targetsAddressed,
        nextSteps: nextStepsVal || f.nextSteps,
      }));
    } catch (e) {
      setAiError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  /* ─── Save ─── */
  const handleSave = async () => {
    if (!form.sessionDate) { setError("Session date is required."); return; }
    const enteredDurationMinutes = form.durationMinutes ? Number(form.durationMinutes) : undefined;
    if (enteredDurationMinutes !== undefined && (!Number.isInteger(enteredDurationMinutes) || enteredDurationMinutes <= 0)) {
      setError("Duration must be a positive whole number of minutes."); return;
    }
    setSaving(true); setError(null);
    try {
      const payload = {
        sessionDate: form.sessionDate,
        content: form.content,
        targetsAddressed: form.targetsAddressed || undefined,
        nextSteps: form.nextSteps || undefined,
        programIds: selectedProgramIds,
        billingCodes: selectedBillingCodes,
        signature,
          appointmentId,
      };
      if (isNew) {
        const { note: created } = await api.notes.create(lid, {
          ...payload,
          ...(enteredDurationMinutes !== undefined ? { durationMinutes: enteredDurationMinutes } : {}),
        });
        navigate(`/app/learners/${lid}/notes/${created.id}`);
      } else {
        await api.notes.update(lid, nid!, {
          ...payload,
          // An empty edit means the existing duration was intentionally removed.
          durationMinutes: enteredDurationMinutes ?? null,
        });
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
        load();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (!form.sessionDate) { setError("Session date is required."); return; }
    const enteredDurationMinutes = form.durationMinutes ? Number(form.durationMinutes) : undefined;
    if (enteredDurationMinutes !== undefined && (!Number.isInteger(enteredDurationMinutes) || enteredDurationMinutes <= 0)) {
      setError("Duration must be a positive whole number of minutes."); return;
    }

    const isBt = user?.role === "rbt" || user?.role === "bt";
    if (isBt && selectedProgramIds.length === 0) {
      setError("Before submitting: select every learner program you worked on in this session.");
      return;
    }
    if (isBt) {
      const missingData = selectedProgramIds.filter((id) => {
        const data = programData[id];
        if (!data) return true;
        const counts = [data.correct, data.incorrect, data.prompted].map((value) => value.trim());
        return counts.some((value) => value === "" || !/^\d+$/.test(value) || Number(value) < 0);
      });
      if (missingData.length > 0) {
        setError("Before submitting: enter actual correct, incorrect, and prompted counts for every selected program. Do not estimate or fabricate data.");
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        sessionDate: form.sessionDate,
        content: form.content,
        targetsAddressed: form.targetsAddressed || undefined,
        nextSteps: form.nextSteps || undefined,
        programIds: selectedProgramIds,
        billingCodes: selectedBillingCodes,
        signature,
          appointmentId,
        status: "draft" as const,
      };
      let submittedNoteId = nid;
      if (isNew) {
        const { note: created } = await api.notes.create(lid, {
          ...payload,
          ...(enteredDurationMinutes !== undefined ? { durationMinutes: enteredDurationMinutes } : {}),
        });
        submittedNoteId = created.id;
      } else {
        await api.notes.update(lid, nid!, {
          ...payload,
          durationMinutes: enteredDurationMinutes ?? null,
        });
      }

      // Only explicit therapist-entered values are sent. Empty fields are
      // rejected above and are never converted into zeroes on the client's behalf.
      if (isBt) {
        for (const programId of selectedProgramIds) {
          const data = programData[programId];
          if (!data) continue;
          await api.programs.trials.create(lid, programId, {
            sessionDate: form.sessionDate,
            correct: Number(data.correct),
            incorrect: Number(data.incorrect),
            prompted: Number(data.prompted),
            ...(data.notes.trim() ? { notes: data.notes.trim() } : {}),
            idempotencyKey: `session-note-${submittedNoteId}-${programId}`,
          });
        }
      }
      await api.notes.submit(lid, submittedNoteId!, signature);
      navigate(`/app/learners/${lid}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const title = isNew
    ? "New Session Note"
    : note
    ? format(new Date(note.sessionDate + "T00:00:00"), "MMM d, yyyy")
    : "Session Note";

  const domainColor: Record<string, string> = {
    Mand: "bg-blue-50 text-blue-700 border-blue-200",
    Tact: "bg-emerald-50 text-emerald-700 border-emerald-200",
    "Listener Responding": "bg-purple-50 text-purple-700 border-purple-200",
    Intraverbal: "bg-amber-50 text-amber-700 border-amber-200",
    "Visual Performance": "bg-rose-50 text-rose-700 border-rose-200",
    Social: "bg-teal-50 text-teal-700 border-teal-200",
  };

  const hasAnyInput =
    Object.values(questionnaire).some((v) => v?.trim()) ||
    Object.keys(yesNoState).length > 0 ||
    selectedProgramIds.length > 0 ||
    selectedBillingCodes.length > 0;

  const noteTypeBadgeColor: Record<string, string> = {
    "97153": "bg-blue-100 text-blue-700",
    "97155": "bg-violet-100 text-violet-700",
    "97156": "bg-teal-100 text-teal-700",
    generic:  "bg-slate-100 text-slate-600",
  };

  return (
    <AppLayout title={title} backHref={`/app/learners/${lid}`}>
      <div className="max-w-2xl mx-auto">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => <div key={i} className="h-24 bg-white rounded-xl border animate-pulse" />)}
          </div>
        ) : (
          <div className="space-y-5">

            {/* ── Session date + learner ── */}
            <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-5">
              {learner && (
                <div className="pb-4 border-b border-border flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Learner</p>
                    <p className="text-base font-semibold text-foreground mt-1">{learner.name}</p>
                  </div>
                  {noteType !== "generic" && (
                    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${noteTypeBadgeColor[noteType]}`}>
                      {noteTypeLabel}
                    </span>
                  )}
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-4 max-w-xl">
                <div className="space-y-1.5">
                  <Label htmlFor="sessionDate" className="text-sm font-semibold">Session Date *</Label>
                  <Input id="sessionDate" data-testid="input-session-date" type="date" value={form.sessionDate}
                    onChange={(e) => setForm((f) => ({ ...f, sessionDate: e.target.value }))}
                    className="rounded-xl" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="durationMinutes" className="text-sm font-semibold">Duration (minutes)</Label>
                  <Input id="durationMinutes" data-testid="input-duration-minutes" type="number" min={1} step={1}
                    value={form.durationMinutes}
                    onChange={(e) => setForm((f) => ({ ...f, durationMinutes: e.target.value }))}
                    placeholder="e.g. 60" className="rounded-xl" />
                </div>
              </div>
              <div className="space-y-1.5 max-w-xl">
                <Label htmlFor="appointment" className="text-sm font-semibold">Appointment (optional)</Label>
                <select
                  id="appointment"
                  value={appointmentId ?? ""}
                  onChange={(event) => setAppointmentId(event.target.value ? Number(event.target.value) : null)}
                  disabled={note?.status === "submitted"}
                  className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">No appointment linked</option>
                  {appointments.map((appointment) => (
                    <option key={appointment.id} value={appointment.id}>
                      {format(new Date(appointment.startsAt), "MMM d, yyyy h:mm a")} – {appointment.title}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  Link the learner/provider appointment used for this session. Late status is calculated only once, when submitted.
                </p>
              </div>
              {!isNew && note && (
                <div className="flex flex-wrap gap-2 text-xs">
                  {note.lateStatus === "late" && (
                    <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 font-semibold text-red-700">Late submission</span>
                  )}
                  {note.lateStatus === "on_time" && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">Submitted on time</span>
                  )}
                  {note.lateStatus === "unknown" && note.status !== "draft" && (
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">Late status unknown</span>
                  )}
                  {note.appointmentLinkage === "unlinked" && (
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">Appointment unlinked</span>
                  )}
                </div>
              )}
            </div>

            {/* ── Billing codes ── */}
            <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-4">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">Billing Codes</h3>
                <span className="text-xs text-muted-foreground ml-1">— selecting a code customises the questionnaire below</span>
                {selectedBillingCodes.filter((c) => !c.includes("-")).length > 0 && (
                  <span className="ml-auto text-xs font-medium text-primary bg-primary/10 rounded-full px-2 py-0.5">
                    {selectedBillingCodes.filter((c) => !c.includes("-")).length} selected
                  </span>
                )}
              </div>
              <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                {BILLING_CODES.map(({ code, label, detail, hasLevels }) => {
                  const selected = selectedBillingCodes.includes(code);
                  const hasL1 = selectedBillingCodes.includes(`${code}-L1`);
                  const hasL2 = selectedBillingCodes.includes(`${code}-L2`);
                  return (
                    <div key={code}>
                      <button
                        type="button"
                        onClick={() => toggleBillingCode(code)}
                        className={`w-full flex items-start gap-3 px-4 py-3.5 text-left transition-colors ${selected ? "bg-primary/5" : "hover:bg-slate-50"}`}
                      >
                        <div className="mt-0.5 shrink-0 text-primary">
                          {selected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-muted-foreground" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">{code}</span>
                            <span className="text-sm font-medium text-foreground">{label}</span>
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">{detail}</p>
                        </div>
                      </button>

                      {/* Level sub-options */}
                      {selected && hasLevels && (
                        <div className="px-12 pb-4 pt-3 bg-primary/5 border-t border-primary/10 space-y-2">
                          <p className="text-xs font-semibold text-foreground">
                            {code === "97155" ? "Your staff level:" : "Session level:"}
                          </p>
                          {code === "97155" ? (
                            /* 97155 — level = who is doing the observation, governs their scope */
                            <div className="space-y-2">
                              {(["L1", "L2"] as const).map((lv) => {
                                const active = lv === "L1" ? hasL1 : hasL2;
                                const label = lv === "L1"
                                  ? "Level 1 — may observe & direct Level 1 or Level 2 sessions"
                                  : "Level 2 — may observe & direct Level 2 sessions only";
                                return (
                                  <button
                                    key={lv}
                                    type="button"
                                    onClick={() => toggleLevel(code, lv)}
                                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl border text-left transition-colors
                                      ${active
                                        ? "bg-primary text-white border-primary"
                                        : "bg-white text-slate-600 border-border hover:border-primary/50"}`}
                                  >
                                    <span className={`text-xs font-bold shrink-0 px-2 py-0.5 rounded-full
                                      ${active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"}`}>
                                      L{lv === "L1" ? "1" : "2"}
                                    </span>
                                    <span className="text-xs font-medium">{label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            /* 97153 — level = session intensity / complexity tier */
                            <div className="flex gap-2">
                              {(["L1", "L2"] as const).map((lv) => {
                                const active = lv === "L1" ? hasL1 : hasL2;
                                return (
                                  <button
                                    key={lv}
                                    type="button"
                                    onClick={() => toggleLevel(code, lv)}
                                    className={`text-xs font-semibold px-3 py-1 rounded-full border transition-colors
                                      ${active
                                        ? "bg-primary text-white border-primary"
                                        : "bg-white text-slate-600 border-border hover:border-primary/50"}`}
                                  >
                                    Level {lv === "L1" ? "1" : "2"}
                                  </button>
                                );
                              })}
                              <p className="text-[10px] text-muted-foreground/70 self-center ml-1">(intensity / complexity tier)</p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ── Programs checklist ── */}
            <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-4">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">Programs Addressed</h3>
                {selectedProgramIds.length > 0 && (
                  <span className="ml-auto text-xs font-medium text-primary bg-primary/10 rounded-full px-2 py-0.5">
                    {selectedProgramIds.length} selected
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                Check each program worked on during this session.
              </p>
              {(user?.role === "rbt" || user?.role === "bt") && (
                <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                  BT/RBT submission requirement: select every program worked on, then enter the actual session data below for each selected program. Drafts may be saved without this information; never guess data.
                </p>
              )}
              {programs.length === 0 ? (
                <div className="text-center py-6 rounded-xl border border-dashed border-border">
                  <BookOpen className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">No active programs for this learner.</p>
                  {canManagePrograms && (
                    <p className="text-xs text-muted-foreground mt-1">Add programs from the learner's Programs tab.</p>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                  {programs.map((program) => {
                    const selected = selectedProgramIds.includes(program.id);
                    const colorClass = program.domain
                      ? (domainColor[program.domain] ?? "bg-slate-50 text-slate-600 border-slate-200")
                      : "bg-slate-50 text-slate-600 border-slate-200";
                    return (
                      <button
                        key={program.id}
                        type="button"
                        onClick={() => toggleProgram(program.id)}
                        className={`w-full flex items-start gap-3 px-4 py-3 text-left transition-colors ${selected ? "bg-primary/5" : "hover:bg-slate-50"}`}
                      >
                        <div className="mt-0.5 shrink-0 text-primary">
                          {selected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-muted-foreground" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-foreground">{program.name}</span>
                            {program.domain && (
                              <span className={`text-[10px] font-semibold uppercase tracking-wide border rounded-full px-2 py-0.5 ${colorClass}`}>
                                {program.domain}
                              </span>
                            )}
                          </div>
                          {program.targetDescription && (
                            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{program.targetDescription}</p>
                          )}
                          {program.promptLevel && (
                            <p className="text-xs text-muted-foreground/70 mt-0.5">Prompt: {program.promptLevel.replace(/_/g, " ")}</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              {(user?.role === "rbt" || user?.role === "bt") && selectedProgramIds.length > 0 && (
                <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <div>
                    <p className="text-sm font-semibold text-foreground">Actual program data for this session</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Record the observed correct, incorrect, and prompted counts for each selected program before submission.
                    </p>
                  </div>
                  {selectedProgramIds.map((programId) => {
                    const program = programs.find((item) => item.id === programId);
                    const data = programData[programId] ?? { correct: "", incorrect: "", prompted: "", notes: "" };
                    return (
                      <div key={programId} className="rounded-lg border border-border bg-white p-3 space-y-3">
                        <p className="text-sm font-medium">{program?.name ?? `Program ${programId}`}</p>
                        <div className="grid grid-cols-3 gap-2">
                          {(["correct", "incorrect", "prompted"] as const).map((field) => (
                            <div key={field} className="space-y-1">
                              <Label className="text-[10px] uppercase tracking-wide">{field}</Label>
                              <Input
                                type="number"
                                min={0}
                                step={1}
                                value={data[field]}
                                onChange={(event) => updateProgramData(programId, field, event.target.value)}
                                placeholder="Observed"
                                className="rounded-lg"
                              />
                            </div>
                          ))}
                        </div>
                        <Input
                          value={data.notes}
                          onChange={(event) => updateProgramData(programId, "notes", event.target.value)}
                          placeholder="Optional factual context for this program"
                          className="rounded-lg text-sm"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ── AI questionnaire ── */}
            <div className="bg-white rounded-2xl border border-border overflow-hidden">
              <button
                type="button"
                onClick={() => setQuestionnaireOpen((o) => !o)}
                className="w-full flex items-center gap-2 px-6 py-4 hover:bg-slate-50 transition-colors text-left"
              >
                <ClipboardList className="w-4 h-4 text-primary shrink-0" />
                <div className="flex-1">
                  <p className="text-sm font-semibold text-foreground">
                    Session Questionnaire
                    {noteType !== "generic" && (
                      <span className={`ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded ${noteTypeBadgeColor[noteType]}`}>
                        {noteType}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {noteType === "97153" && "BT/RBT direct therapy documentation — select billing code above first"}
                    {noteType === "97155" && "BCBA protocol modification & clinical oversight documentation"}
                    {noteType === "97156" && "Caregiver training session documentation"}
                    {noteType === "generic" && "Answer these to generate an AI session note automatically"}
                  </p>
                </div>
                {questionnaireOpen
                  ? <ChevronUp className="w-4 h-4 text-muted-foreground" />
                  : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
              </button>

              {questionnaireOpen && (
                <div className="px-6 pb-6 space-y-5 border-t border-border pt-5">
                  {activeQuestions.map((q) => (
                    <div key={q.id} className="space-y-2">
                      <Label className="text-sm font-medium text-foreground">{q.label}</Label>

                      {q.type === "select" && (
                        <div className="flex flex-wrap gap-2">
                          {q.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setQ(q.id, questionnaire[q.id] === opt ? "" : opt)}
                              className={`text-xs px-3 py-1.5 rounded-full border transition-colors font-medium
                                ${questionnaire[q.id] === opt
                                  ? "bg-primary text-white border-primary"
                                  : "bg-white text-slate-600 border-border hover:border-primary/50 hover:text-primary"}`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}

                      {q.type === "text" && (
                        <Input
                          value={questionnaire[q.id] ?? ""}
                          onChange={(e) => setQ(q.id, e.target.value)}
                          placeholder={q.placeholder}
                          className="rounded-xl text-sm"
                        />
                      )}

                      {q.type === "yesno-detail" && (
                        <div className="space-y-2">
                          <div className="flex gap-2">
                            {["Yes", "No"].map((opt) => {
                              const isYes = opt === "Yes";
                              const active = yesNoState[q.id] === isYes && yesNoState[q.id] !== undefined;
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => setYN(q.id, isYes)}
                                  className={`text-xs px-4 py-1.5 rounded-full border transition-colors font-medium
                                    ${active
                                      ? "bg-primary text-white border-primary"
                                      : "bg-white text-slate-600 border-border hover:border-primary/50"}`}
                                >
                                  {opt}
                                </button>
                              );
                            })}
                          </div>
                          {yesNoState[q.id] === true && (
                            <Textarea
                              value={questionnaire[`${q.id}_detail`] ?? ""}
                              onChange={(e) => setQ(`${q.id}_detail`, e.target.value)}
                              placeholder={q.detailPlaceholder}
                              className="rounded-xl text-sm min-h-[80px] resize-y"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="pt-2 border-t border-border">
                    {aiError && (
                      <div className="mb-3 bg-destructive/10 text-destructive text-xs rounded-xl px-4 py-2">
                        {aiError}
                      </div>
                    )}
                    <Button
                      type="button"
                      onClick={handleGenerate}
                      disabled={generating || !hasAnyInput}
                      className="w-full gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white rounded-xl"
                    >
                      {generating
                        ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating note…</>
                        : <><Sparkles className="w-4 h-4" /> Generate Session Note with AI</>}
                    </Button>
                    <p className="text-xs text-muted-foreground text-center mt-2">
                      AI fills in the note below — review and edit before saving.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* ── Note text fields ── */}
            <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-6">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-foreground">Session Note</p>
                {form.content && (
                  <span className="text-xs text-muted-foreground">Review and edit before saving</span>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="content" className="text-sm font-medium">
                  {noteType === "97156" ? "Training Session Notes" : "Session Notes"}
                </Label>
                <Textarea
                  id="content"
                  value={form.content}
                  onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
                  placeholder={
                    noteType === "97156"
                      ? "Document what was trained, caregiver participation, skill demonstration quality, and plans discussed…"
                      : noteType === "97155"
                      ? "Document BCBA clinical decisions, protocol modifications, data review findings, and recommendations…"
                      : "Document behaviors observed, programs run, prompting used, learner responses, and progress toward goals…"
                  }
                  className="rounded-xl min-h-[200px] resize-y text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="targets" className="text-sm font-medium">
                  {noteType === "97156" ? "Skills / Strategies Addressed" : "Targets Addressed"}
                </Label>
                <Textarea
                  id="targets"
                  value={form.targetsAddressed}
                  onChange={(e) => setForm((f) => ({ ...f, targetsAddressed: e.target.value }))}
                  placeholder={
                    noteType === "97156"
                      ? "List the ABA strategies or skills the caregiver was trained on…"
                      : "List the skill targets worked on during this session…"
                  }
                  className="rounded-xl min-h-[80px] resize-y text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nextSteps" className="text-sm font-medium">Next Steps</Label>
                <Textarea
                  id="nextSteps"
                  value={form.nextSteps}
                  onChange={(e) => setForm((f) => ({ ...f, nextSteps: e.target.value }))}
                  placeholder={
                    noteType === "97156"
                      ? "Next training goals, home programming plan, follow-up items for caregiver…"
                      : noteType === "97155"
                      ? "Clinical follow-up items, upcoming protocol changes, reassessment needs…"
                      : "What should the next session focus on? Any parent coaching or follow-up items…"
                  }
                  className="rounded-xl min-h-[80px] resize-y text-sm"
                />
              </div>
            </div>

            {/* ── Signature ── */}
            <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PenLine className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Therapist Signature</h3>
                </div>
                {signature && (
                  <span className="flex items-center gap-1 text-xs font-semibold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full">
                    <BadgeCheck className="w-3.5 h-3.5" /> Signed
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                Sign to confirm this session note is accurate and complete.
              </p>
              <SignaturePad value={signature} onChange={setSignature} />
            </div>

            {error && (
              <div className="bg-destructive/10 text-destructive text-sm rounded-xl px-4 py-3">{error}</div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 pb-8">
              <Button variant="outline" onClick={() => navigate(`/app/learners/${lid}`)} className="rounded-xl">
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving}
                className={`rounded-xl gap-2 min-w-[120px] transition-colors
                  ${saved ? "bg-green-600 hover:bg-green-600" : "bg-primary hover:bg-primary/90"} text-white`}
              >
                {saving
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</>
                  : saved
                  ? "Draft Saved ✓"
                  : <><Save className="w-4 h-4" /> Save Draft</>}
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={saving}
                className="rounded-xl gap-2 min-w-[140px] bg-primary hover:bg-primary/90 text-white"
              >
                {saving
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> Submitting…</>
                  : "Submit Note"}
              </Button>
            </div>

          </div>
        )}
      </div>
    </AppLayout>
  );
}
