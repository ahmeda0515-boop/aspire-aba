import { Router } from "express";
import { openai } from "@workspace/integrations-openai-ai-server";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router = Router();
router.use(requireAuth, requireTenant);

/* ─── Note-type system prompts ───────────────────────────────────────────────
 * Each billing code type demands different documentation language, focus, and
 * structure to satisfy quality and compliance standards.
 * ─────────────────────────────────────────────────────────────────────────── */

const SYSTEM_PROMPTS: Record<string, string> = {
  "97153": `You are an ABA therapy documentation specialist writing a 97153 session note for a BT/RBT.

Documentation requirements for 97153 (Adaptive Behavior Treatment by Protocol):
- Written from the perspective of the direct therapy technician (BT/RBT)
- Must document: learner's name (use it), session date, programs run, learner responses and data trends, prompting hierarchy used, reinforcement strategies, any problem behavior and how it was managed per the BIP, and progress toward treatment goals
- Use objective, observable, measurable language — avoid subjective or inferential statements
- Write in third-person ("The learner demonstrated...", "The technician provided...")
- Structure: opening narrative (mood/setting) → programs addressed and learner responses → behavior observations → reinforcement summary → closing with next steps
- Do NOT include clinical decisions, protocol modifications, or diagnostic impressions — that belongs in a BCBA note
- Length: 175–300 words
- No bullet points, no headers, no markdown — cohesive prose paragraphs only`,

  "97155": `You are writing a 97155 Observation and Direction session note.

Documentation requirements for 97155 (Observation and Direction):
- This note documents a qualified staff member observing a therapy session and providing clinical direction
- Level 1 staff may observe and direct sessions for Level 1 or Level 2 learners; Level 2 staff may only observe and direct Level 2 sessions — reflect whichever level applies based on the billing code details provided
- Must document: who conducted the observation and at what level, the session that was observed, treatment integrity findings, any clinical direction given and why, protocol modifications if any and their rationale, behavioral observations, feedback provided to the direct therapist, and updated recommendations
- Use language such as: "The supervising clinician observed [learner] receiving direct therapy services...", "The observer directed the therapist to...", "Treatment integrity was assessed and...", "Clinical direction was provided regarding..."
- Write in third-person
- Structure: observation context (observer level, session observed) → treatment integrity assessment → clinical direction provided and rationale → behavioral observations → feedback to therapist → updated recommendations
- Length: 200–325 words
- No bullet points, no headers, no markdown — cohesive clinical prose only`,

  "97156": `You are a licensed BCBA writing a 97156 session note documenting a family/caregiver training session.

Documentation requirements for 97156 (Family Adaptive Behavior Treatment Guidance):
- This note documents a caregiver training session, NOT direct learner therapy
- Must include: who participated, what ABA strategies or skills were trained, the caregiver's level of demonstration and skill acquisition, any barriers to home implementation identified and addressed, generalization planning, home/community programming discussed, and next training goals
- Use language appropriate for caregiver training: "caregiver was trained on...", "caregiver demonstrated...", "clinician modeled...", "caregiver reported..."
- Highlight observable progress in caregiver skill acquisition
- Write in third-person
- Structure: participants and session purpose → skills/strategies trained → caregiver demonstration quality → barriers and solutions → generalization and home plan → next session goals
- Length: 175–275 words
- No bullet points, no headers, no markdown — cohesive prose paragraphs only`,

  "generic": `You are a licensed Board Certified Behavior Analyst (BCBA) assistant that writes professional ABA therapy session notes.
Write clear, clinical, concise, and objective session notes in third-person.
Structure the note with: a brief narrative summary, programs addressed and learner responses, behavior observations, prompting used, and next steps.
Use professional ABA terminology. Do not use bullet points — write in cohesive prose paragraphs.
Length: 150–300 words. No headers or markdown formatting.`,
};

/* ─── Billing code labels ──────────────────────────────────────── */
const BILLING_LABELS: Record<string, string> = {
  "97153":    "97153 – Adaptive Behavior Treatment by Protocol (BT/RBT-delivered, BCBA-designed)",
  "97153-L1": "97153 Level 1 (lower complexity/intensity)",
  "97153-L2": "97153 Level 2 (higher complexity/intensity)",
  "97155":    "97155 – Observation and Direction",
  "97155-L1": "97155 Observation and Direction – Level 1 staff (authorized to observe and direct Level 1 or Level 2 sessions)",
  "97155-L2": "97155 Observation and Direction – Level 2 staff (authorized to observe and direct Level 2 sessions only)",
  "97156":    "97156 – Family Adaptive Behavior Treatment Guidance (caregiver training)",
  "H0046":    "H0046 – Travel (travel time to/from client home or community setting)",
  "T1024":    "T1024 – Coordinated Care Conference (care coordination with providers, school staff, or other stakeholders)",
};

/**
 * POST /api/ai/generate-note
 * Body: { learnerName, sessionDate, noteType, programs, questionnaire, billingCodes }
 * Returns: { note: string }
 */
router.post("/ai/generate-note", async (req, res): Promise<void> => {
  try {
    const {
      learnerName,
      sessionDate,
      noteType = "generic",
      programs = [],
      questionnaire = {},
      billingCodes = [],
    } = req.body as {
      learnerName: string;
      sessionDate: string;
      noteType?: string;
      programs: { name: string; domain?: string; promptLevel?: string }[];
      questionnaire: Record<string, string>;
      billingCodes: string[];
    };

    if (!learnerName) {
      res.status(400).json({ error: "learnerName is required" });
      return;
    }

    const systemPrompt = SYSTEM_PROMPTS[noteType] ?? SYSTEM_PROMPTS["generic"];

    const programList =
      programs.length > 0
        ? programs
            .map(
              (p) =>
                `- ${p.name}` +
                (p.domain ? ` (${p.domain})` : "") +
                (p.promptLevel ? `, current prompt level: ${p.promptLevel.replace(/_/g, " ")}` : "")
            )
            .join("\n")
        : "No programs specified.";

    const qLines = Object.entries(questionnaire)
      .filter(([, v]) => v?.trim())
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n");

    const billingLine =
      billingCodes.length > 0
        ? billingCodes.map((c) => BILLING_LABELS[c] ?? c).join("\n")
        : "Not specified";

    // Level detail for prompt context
    const levelNote =
      billingCodes.includes("97153-L1") || billingCodes.includes("97155-L1")
        ? "This is a Level 1 service (lower complexity)."
        : billingCodes.includes("97153-L2") || billingCodes.includes("97155-L2")
        ? "This is a Level 2 service (higher complexity/intensity — ensure note reflects this through detail and clinical depth)."
        : "";

    const userPrompt = `Generate a professional ABA session note for the following session.

Learner: ${learnerName}
Session Date: ${sessionDate}
Note Type: ${noteType}
${levelNote ? `\nService Level: ${levelNote}` : ""}

Billing Codes:
${billingLine}

Programs Addressed:
${programList}

Session Data / Questionnaire Responses:
${qLines || "No additional data provided — write a professional note based on the programs and billing codes."}

Write the complete session note now.`;

    const response = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 700,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    });

    const note = response.choices[0]?.message?.content?.trim() ?? "";
    res.json({ note });
  } catch (err) {
    console.error("POST /ai/generate-note error:", err);
    res.status(500).json({ error: "Failed to generate note" });
  }
});

export default router;
