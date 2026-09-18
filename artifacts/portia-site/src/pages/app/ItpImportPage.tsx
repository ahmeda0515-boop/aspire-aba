import { useState, useEffect } from "react";
import { useLocation, Link } from "wouter";
import { useAuth } from "@/lib/useAuth";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { AlertTriangle, CheckCircle2, FileJson, Loader2, User, ArrowLeft } from "lucide-react";
import { api, type Learner, type TeamMember } from "@/lib/api";
import { canManageItpImport } from "@/lib/itpImportAccess";
import { usePreviewItpImport, useCommitItpImport } from "@workspace/api-client-react";
import type { 
  ItpImportDraft, 
  ItpImportCommit, 
  ItpImportProgramDecision,
  ItpImportPreview,
  ItpImportCommitResult
} from "@workspace/api-client-react";

export default function ItpImportPage() {
  const { user } = useAuth();
  const canManage = canManageItpImport(user?.role);
  const [, setLocation] = useLocation();

  const [step, setStep] = useState<"input" | "review" | "preview" | "success">("input");
  const [jsonInput, setJsonInput] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);

  const [draft, setDraft] = useState<ItpImportDraft | null>(null);
  const [confirmations, setConfirmations] = useState({
    identity: false,
    dateOfBirth: false,
    diagnosis: false,
    assignedBcba: false,
  });

  const [previewResult, setPreviewResult] = useState<ItpImportPreview | null>(null);
  const [commitResult, setCommitResult] = useState<ItpImportCommitResult | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const previewMutation = usePreviewItpImport();
  const commitMutation = useCommitItpImport();

  const [learners, setLearners] = useState<Learner[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [referenceDataError, setReferenceDataError] = useState<string | null>(null);

  useEffect(() => {
    if (!canManage) return;
    Promise.all([api.learners.list(), api.team.list()])
      .then(([learnerResponse, memberResponse]) => {
        setLearners(learnerResponse.learners);
        setMembers(memberResponse.members);
        setReferenceDataError(null);
      })
      .catch(() => setReferenceDataError("Learners and team members could not be loaded. Refresh before reviewing this import."));
  }, [canManage]);

  if (!canManage) {
    return (
      <AppLayout title="ITP Import" backHref="/app/learners">
        <div className="flex flex-col items-center justify-center py-20">
          <AlertTriangle className="w-12 h-12 text-destructive mb-4" />
          <h2 className="text-xl font-bold text-foreground">Access Denied</h2>
          <p className="text-muted-foreground mt-2">You do not have permission to access the ITP import tool.</p>
        </div>
      </AppLayout>
    );
  }

  const handleParse = () => {
    try {
      const parsed = JSON.parse(jsonInput);
      if (!parsed.learner || !parsed.programs || !Array.isArray(parsed.programs)) {
        throw new Error("Invalid JSON: missing learner or programs array");
      }
      if (parsed.programs.length === 0) {
        throw new Error("Invalid JSON: programs array is empty");
      }
      
      const programs = parsed.programs.map((value: unknown, index: number) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          throw new Error(`Invalid JSON: program ${index + 1} must be an object`);
        }
        const program = value as Record<string, any>;
        const proposed = program.proposed && typeof program.proposed === "object" && !Array.isArray(program.proposed)
          ? program.proposed
          : {};
        return {
          ...program,
          sourceObjective: typeof program.sourceObjective === "string" ? program.sourceObjective : "",
          baseline: typeof program.baseline === "string" ? program.baseline : "",
          currentProgress: typeof program.currentProgress === "string" ? program.currentProgress : "",
          phase: typeof program.phase === "string" ? program.phase : "",
          masteryCriteria: typeof program.masteryCriteria === "string" ? program.masteryCriteria : "",
          confidenceWarnings: Array.isArray(program.confidenceWarnings)
            ? program.confidenceWarnings.filter((warning): warning is string => typeof warning === "string")
            : [],
          decision: program.decision ?? "approve",
          proposed: {
            ...proposed,
            name: typeof proposed.name === "string" ? proposed.name : "",
            masteryCriteria: typeof proposed.masteryCriteria === "string" ? proposed.masteryCriteria : "",
            phase: proposed.phase ?? "acquisition",
            masteryPct: proposed.masteryPct ?? 80,
            masterySessions: proposed.masterySessions ?? 3,
          },
        };
      });

      setDraft({
        learner: {
          ...parsed.learner,
          mode: parsed.learner.mode || "new",
          assignedBcbaUserId: parsed.learner.assignedBcbaUserId || "",
        },
        programs,
      });
      setConfirmations({ identity: false, dateOfBirth: false, diagnosis: false, assignedBcba: false });
      setPreviewResult(null);
      setCommitResult(null);
      setIdempotencyKey(crypto.randomUUID());
      setStep("review");
      setParseError(null);
    } catch (e: any) {
      setParseError(e.message || "Could not parse JSON. Please ensure it is correctly formatted.");
    }
  };

  const updateLearner = (updates: Partial<ItpImportDraft["learner"]>) => {
    setDraft(prev => prev ? {
      ...prev,
      learner: { ...prev.learner, ...updates } as ItpImportDraft["learner"],
    } : null);
    setConfirmations({ identity: false, dateOfBirth: false, diagnosis: false, assignedBcba: false });
  };

  const updateProgram = (index: number, updates: Partial<ItpImportDraft["programs"][0]["proposed"]>) => {
    setDraft(prev => {
      if (!prev) return null;
      const newPrograms = [...prev.programs];
      newPrograms[index] = {
        ...newPrograms[index],
        proposed: { ...newPrograms[index].proposed, ...updates }
      };
      return { ...prev, programs: newPrograms };
    });
  };

  const updateProgramDecision = (index: number, decision: ItpImportProgramDecision) => {
    setDraft(prev => {
      if (!prev) return null;
      const newPrograms = [...prev.programs];
      newPrograms[index] = { ...newPrograms[index], decision };
      return { ...prev, programs: newPrograms };
    });
  };

  const isReviewValid = () => {
    if (!confirmations.identity || !confirmations.dateOfBirth || !confirmations.diagnosis || !confirmations.assignedBcba) return false;
    if (!draft?.learner.name.trim() || !draft.learner.dateOfBirth || !draft.learner.diagnosis.trim() || !draft.learner.assignedBcbaUserId) return false;
    if (draft.learner.mode === 'existing' && !draft.learner.learnerId) return false;
    return true;
  };

  const handlePreview = () => {
    if (!draft || !isReviewValid()) return;
    
    const payload: ItpImportDraft = {
      ...draft,
      learner: {
        ...draft.learner,
        confirmations: { identity: true, dateOfBirth: true, diagnosis: true, assignedBcba: true }
      }
    };

    previewMutation.mutate({ data: payload }, {
      onSuccess: (data) => {
        setPreviewResult(data);
        setStep("preview");
      }
    });
  };

  const handleCommit = () => {
    if (!draft || !isReviewValid()) return;
    
    const payload: ItpImportCommit = {
      ...draft,
      learner: {
        ...draft.learner,
        confirmations: { identity: true, dateOfBirth: true, diagnosis: true, assignedBcba: true }
      },
      idempotencyKey
    };

    commitMutation.mutate({ data: payload }, {
      onSuccess: (data) => {
        setCommitResult(data);
        setStep("success");
      }
    });
  };

  return (
    <AppLayout title="ITP Import" backHref="/app/learners">
      <div className="max-w-4xl mx-auto py-6 space-y-8">
        
        {step === "input" && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-foreground">Import ITP</h2>
              <p className="text-muted-foreground text-sm mt-1">
                Paste a structured JSON export of an Individualized Treatment Plan to review and import into Portia.
              </p>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900" data-testid="notice-source-retention">
              The draft is reviewed in this browser. Aspire sends the structured draft for validation, but stores only approved learner/program records and metadata about the import—not the source ITP.
            </div>

            <Card className="rounded-2xl border-dashed">
              <CardContent className="pt-6">
                <Textarea 
                  placeholder="Paste ITP JSON here..." 
                  className="min-h-[400px] font-mono text-sm bg-slate-50/50 p-4 border-slate-200 focus-visible:ring-primary/50"
                  value={jsonInput}
                  onChange={e => setJsonInput(e.target.value)}
                  data-testid="input-json-draft"
                />
                {parseError && (
                  <div className="mt-4 p-3 bg-destructive/10 border border-destructive/20 text-destructive text-sm rounded-lg flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" /> {parseError}
                  </div>
                )}
                <div className="mt-6 flex justify-end">
                  <Button data-testid="button-parse-json" onClick={handleParse} disabled={!jsonInput.trim()} className="gap-2 rounded-xl bg-primary text-white">
                    <FileJson className="w-4 h-4" /> Parse JSON
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {step === "review" && draft && (
          <div className="space-y-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-foreground">Review ITP Draft</h2>
                <p className="text-muted-foreground text-sm mt-1">
                  Verify learner details and approve or reject proposed programs.
                </p>
              </div>
              <Button variant="outline" onClick={() => setStep("input")} className="rounded-xl gap-2">
                <ArrowLeft className="w-4 h-4" /> Back to JSON
              </Button>
            </div>

            {referenceDataError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm font-medium text-destructive" data-testid="error-reference-data">
                {referenceDataError}
              </div>
            )}

            <div className="bg-white rounded-2xl border border-border p-6 shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-6">Learner Details</h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                <div className="space-y-5">
                  <div className="space-y-1.5">
                    <Label>Import Mode</Label>
                    <Select 
                      value={draft.learner.mode} 
                      onValueChange={(val: any) => updateLearner({ mode: val, learnerId: undefined })}
                    >
                      <SelectTrigger className="rounded-xl" data-testid="select-import-mode"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new">Create New Learner</SelectItem>
                        <SelectItem value="existing">Update Existing Learner</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {draft.learner.mode === "existing" && (
                    <div className="space-y-1.5">
                      <Label>Select Learner</Label>
                      <Select 
                        value={draft.learner.learnerId?.toString() || ""}
                        onValueChange={(val) => {
                          const l = learners.find(x => x.id.toString() === val);
                          updateLearner({ 
                            learnerId: parseInt(val),
                            name: l?.name || draft.learner.name,
                            dateOfBirth: l?.dateOfBirth || draft.learner.dateOfBirth,
                             diagnosis: l?.diagnosis || draft.learner.diagnosis,
                             assignedBcbaUserId: l?.therapistId || draft.learner.assignedBcbaUserId,
                          });
                        }}
                      >
                         <SelectTrigger className="rounded-xl" data-testid="select-existing-learner"><SelectValue placeholder="Choose learner..." /></SelectTrigger>
                        <SelectContent>
                          {learners.map(l => (
                            <SelectItem key={l.id} value={l.id.toString()}>{l.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label>Name</Label>
                    <Input className="rounded-xl" value={draft.learner.name} onChange={e => updateLearner({ name: e.target.value })} data-testid="input-learner-name" />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Date of Birth</Label>
                    <Input type="date" className="rounded-xl" value={draft.learner.dateOfBirth} onChange={e => updateLearner({ dateOfBirth: e.target.value })} data-testid="input-learner-dob" />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Diagnosis</Label>
                    <Input className="rounded-xl" value={draft.learner.diagnosis} onChange={e => updateLearner({ diagnosis: e.target.value })} data-testid="input-learner-diagnosis" />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Assigned BCBA</Label>
                    <Select 
                      value={draft.learner.assignedBcbaUserId} 
                      onValueChange={val => updateLearner({ assignedBcbaUserId: val })}
                    >
                      <SelectTrigger className="rounded-xl" data-testid="select-assigned-bcba"><SelectValue placeholder="Select BCBA..." /></SelectTrigger>
                      <SelectContent>
                        {members.filter(m => m.status === "active" && (m.role === "bcba" || m.role === "admin" || m.role === "org_admin")).map(m => (
                          <SelectItem key={m.id} value={m.id}>{m.firstName} {m.lastName}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="bg-slate-50 p-6 rounded-2xl border border-slate-100/60 shadow-inner">
                  <h4 className="font-bold text-slate-800 mb-2">Clinical Confirmations</h4>
                  <p className="text-sm text-slate-500 mb-6 leading-relaxed">
                    Accountability check: Please verify the following information before proceeding.
                  </p>
                  
                  <div className="space-y-5">
                    <div className="flex items-start space-x-3">
                      <Checkbox id="conf-identity" checked={confirmations.identity} onCheckedChange={(c) => setConfirmations(prev => ({ ...prev, identity: !!c }))} data-testid="checkbox-confirm-identity" />
                      <Label htmlFor="conf-identity" className="text-sm font-medium leading-snug cursor-pointer">I confirm the learner identity matches the source document.</Label>
                    </div>
                    <div className="flex items-start space-x-3">
                      <Checkbox id="conf-dob" checked={confirmations.dateOfBirth} onCheckedChange={(c) => setConfirmations(prev => ({ ...prev, dateOfBirth: !!c }))} data-testid="checkbox-confirm-dob" />
                      <Label htmlFor="conf-dob" className="text-sm font-medium leading-snug cursor-pointer">I confirm the date of birth is accurate.</Label>
                    </div>
                    <div className="flex items-start space-x-3">
                      <Checkbox id="conf-diag" checked={confirmations.diagnosis} onCheckedChange={(c) => setConfirmations(prev => ({ ...prev, diagnosis: !!c }))} data-testid="checkbox-confirm-diagnosis" />
                      <Label htmlFor="conf-diag" className="text-sm font-medium leading-snug cursor-pointer">I confirm the diagnosis is correctly transcribed.</Label>
                    </div>
                    <div className="flex items-start space-x-3">
                      <Checkbox id="conf-bcba" checked={confirmations.assignedBcba} onCheckedChange={(c) => setConfirmations(prev => ({ ...prev, assignedBcba: !!c }))} data-testid="checkbox-confirm-bcba" />
                      <Label htmlFor="conf-bcba" className="text-sm font-medium leading-snug cursor-pointer">I confirm the assigned BCBA is responsible for this case.</Label>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <h3 className="text-xl font-bold text-foreground">Proposed Programs</h3>
              {draft.programs.map((prog, idx) => (
                <div key={idx} className={`bg-white rounded-2xl border transition-all ${
                  prog.decision === 'reject' ? 'border-destructive/30 opacity-75' : 
                  prog.decision === 'defer' ? 'border-amber-500/30' : 
                  'border-border hover:border-primary/30'
                }`}>
                  <div className="bg-slate-50/80 px-6 py-4 border-b flex items-center justify-between rounded-t-2xl">
                    <div className="flex items-center gap-3">
                      <span className="bg-primary/10 text-primary font-bold w-7 h-7 rounded-lg flex items-center justify-center text-sm">{idx + 1}</span>
                      <h4 className="font-bold text-slate-800">{prog.proposed.name || "Unnamed Program"}</h4>
                    </div>
                    <div className="flex p-1 bg-slate-200/50 rounded-xl">
                      <button 
                        className={`px-5 py-1.5 text-sm font-bold rounded-lg transition-colors ${prog.decision === 'approve' ? 'bg-white shadow-sm text-primary' : 'text-slate-500 hover:text-slate-700'}`}
                        onClick={() => updateProgramDecision(idx, 'approve')}
                         data-testid={`button-approve-program-${idx}`}
                      >Approve</button>
                      <button 
                        className={`px-5 py-1.5 text-sm font-bold rounded-lg transition-colors ${prog.decision === 'defer' ? 'bg-white shadow-sm text-amber-600' : 'text-slate-500 hover:text-slate-700'}`}
                        onClick={() => updateProgramDecision(idx, 'defer')}
                         data-testid={`button-defer-program-${idx}`}
                      >Defer</button>
                      <button 
                        className={`px-5 py-1.5 text-sm font-bold rounded-lg transition-colors ${prog.decision === 'reject' ? 'bg-white shadow-sm text-destructive' : 'text-slate-500 hover:text-slate-700'}`}
                        onClick={() => updateProgramDecision(idx, 'reject')}
                         data-testid={`button-reject-program-${idx}`}
                      >Reject</button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border">
                    <div className="p-6 space-y-5 bg-slate-50/30">
                      <h5 className="text-xs font-bold uppercase tracking-widest text-slate-500">Source Information</h5>
                      <div className="space-y-4">
                        <div>
                          <Label className="text-xs text-slate-500">Source Objective</Label>
                          <Textarea 
                            className="text-sm mt-1 bg-white border-slate-200 min-h-[80px] rounded-lg"
                            value={prog.sourceObjective} 
                            onChange={(e) => setDraft(prev => prev ? { ...prev, programs: prev.programs.map((p, i) => i === idx ? { ...p, sourceObjective: e.target.value } : p) } : null)}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label className="text-xs text-slate-500">Baseline</Label>
                            <Textarea 
                              className="text-sm mt-1 bg-white border-slate-200 min-h-[80px] rounded-lg"
                              value={prog.baseline} 
                              onChange={(e) => setDraft(prev => prev ? { ...prev, programs: prev.programs.map((p, i) => i === idx ? { ...p, baseline: e.target.value } : p) } : null)}
                            />
                          </div>
                          <div>
                            <Label className="text-xs text-slate-500">Current Progress</Label>
                            <Textarea 
                              className="text-sm mt-1 bg-white border-slate-200 min-h-[80px] rounded-lg"
                              value={prog.currentProgress} 
                              onChange={(e) => setDraft(prev => prev ? { ...prev, programs: prev.programs.map((p, i) => i === idx ? { ...p, currentProgress: e.target.value } : p) } : null)}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label className="text-xs text-slate-500">Source Phase</Label>
                            <Input 
                              className="text-sm mt-1 bg-white border-slate-200 rounded-lg"
                              value={prog.phase} 
                              onChange={(e) => setDraft(prev => prev ? { ...prev, programs: prev.programs.map((p, i) => i === idx ? { ...p, phase: e.target.value } : p) } : null)}
                            />
                          </div>
                          <div>
                            <Label className="text-xs text-slate-500">Source Mastery Criteria</Label>
                            <Input 
                              className="text-sm mt-1 bg-white border-slate-200 rounded-lg"
                              value={prog.masteryCriteria} 
                              onChange={(e) => setDraft(prev => prev ? { ...prev, programs: prev.programs.map((p, i) => i === idx ? { ...p, masteryCriteria: e.target.value } : p) } : null)}
                            />
                          </div>
                        </div>
                        <div className="bg-amber-50/80 border border-amber-200/50 rounded-xl p-4">
                            <div className="flex items-center gap-2 mb-2">
                              <AlertTriangle className="w-4 h-4 text-amber-600" />
                              <span className="text-xs font-bold text-amber-800 uppercase tracking-wide">Confidence Warnings</span>
                            </div>
                            <Textarea
                              className="min-h-[72px] border-amber-200 bg-white text-sm text-amber-900"
                              value={prog.confidenceWarnings.join("\n")}
                              placeholder="One warning per line; leave blank when the extraction is clear."
                              onChange={(event) => setDraft(prev => prev ? {
                                ...prev,
                                programs: prev.programs.map((program, programIndex) => programIndex === idx
                                  ? { ...program, confidenceWarnings: event.target.value.split("\n").map(value => value.trim()).filter(Boolean) }
                                  : program),
                              } : null)}
                              data-testid={`input-confidence-warnings-${idx}`}
                            />
                          </div>
                      </div>
                    </div>

                    <div className="p-6 space-y-5">
                      <h5 className="text-xs font-bold uppercase tracking-widest text-slate-500">Proposed Program Settings</h5>
                      <div className="grid grid-cols-2 gap-5">
                        <div className="col-span-2 space-y-1.5">
                          <Label>Name</Label>
                          <Input className="rounded-xl font-medium" value={prog.proposed.name} onChange={e => updateProgram(idx, { name: e.target.value })} data-testid={`input-program-name-${idx}`} />
                        </div>
                        <div className="col-span-2 space-y-1.5">
                          <Label>Target Description</Label>
                          <Textarea className="rounded-xl min-h-[80px]" value={prog.proposed.targetDescription || ""} onChange={e => updateProgram(idx, { targetDescription: e.target.value })} />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Domain</Label>
                          <Input className="rounded-xl" value={prog.proposed.domain || ""} onChange={e => updateProgram(idx, { domain: e.target.value })} />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Phase</Label>
                          <Select value={prog.proposed.phase} onValueChange={(val: any) => updateProgram(idx, { phase: val })}>
                            <SelectTrigger className="rounded-xl"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="acquisition">Acquisition</SelectItem>
                              <SelectItem value="fluency">Fluency</SelectItem>
                              <SelectItem value="maintenance">Maintenance</SelectItem>
                              <SelectItem value="generalization">Generalization</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                         <div className="space-y-1.5">
                           <Label>Prompt Level</Label>
                           <Input className="rounded-xl" value={prog.proposed.promptLevel || ""} onChange={e => updateProgram(idx, { promptLevel: e.target.value })} />
                         </div>
                         <div className="space-y-1.5">
                           <Label>Status</Label>
                           <Select value={prog.proposed.status || "active"} onValueChange={(val: any) => updateProgram(idx, { status: val })}>
                             <SelectTrigger className="rounded-xl"><SelectValue /></SelectTrigger>
                             <SelectContent>
                               <SelectItem value="active">Active</SelectItem>
                               <SelectItem value="mastered">Mastered</SelectItem>
                               <SelectItem value="on_hold">On hold</SelectItem>
                               <SelectItem value="discontinued">Discontinued</SelectItem>
                             </SelectContent>
                           </Select>
                         </div>
                        <div className="col-span-2 space-y-1.5">
                          <Label>Mastery Criteria (Narrative)</Label>
                          <Textarea className="rounded-xl min-h-[60px]" value={prog.proposed.masteryCriteria} onChange={e => updateProgram(idx, { masteryCriteria: e.target.value })} />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Mastery Target (%)</Label>
                          <Input type="number" className="rounded-xl" value={prog.proposed.masteryPct} onChange={e => updateProgram(idx, { masteryPct: Number(e.target.value) })} />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Consecutive Sessions</Label>
                          <Input type="number" className="rounded-xl" value={prog.proposed.masterySessions} onChange={e => updateProgram(idx, { masterySessions: Number(e.target.value) })} />
                        </div>
                         <div className="space-y-1.5">
                           <Label>Start Date</Label>
                           <Input type="date" className="rounded-xl" value={prog.proposed.startDate || ""} onChange={e => updateProgram(idx, { startDate: e.target.value || null })} />
                         </div>
                         <div className="col-span-2 space-y-1.5">
                           <Label>Notes</Label>
                           <Textarea className="rounded-xl min-h-[72px]" value={prog.proposed.notes || ""} onChange={e => updateProgram(idx, { notes: e.target.value })} />
                         </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="sticky bottom-0 bg-white/90 backdrop-blur-md border-t border-border p-4 flex justify-between items-center rounded-t-2xl shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)]">
              <div>
                {previewMutation.isError && (
                  <p className="text-sm text-destructive font-medium">{previewMutation.error?.message || "Error validating draft."}</p>
                )}
              </div>
              <Button 
                data-testid="button-preview-import"
                size="lg" 
                className="bg-primary text-white rounded-xl px-8 gap-2"
                disabled={!isReviewValid() || previewMutation.isPending}
                onClick={handlePreview}
              >
                {previewMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                Preview Import
              </Button>
            </div>
          </div>
        )}

        {step === "preview" && previewResult && (
          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4">
            <div>
              <h2 className="text-2xl font-bold text-foreground">Import Preview</h2>
              <p className="text-muted-foreground text-sm mt-1">
                Review the validation results before committing to the database.
              </p>
            </div>
            
            <div className="grid grid-cols-3 gap-6">
              <div className="bg-white border rounded-2xl p-6 text-center shadow-sm">
                <p className="text-sm text-slate-500 font-bold uppercase tracking-wider mb-2">Approved</p>
                <p className="text-5xl font-bold text-primary">{previewResult.approvedCount}</p>
              </div>
              <div className="bg-white border rounded-2xl p-6 text-center shadow-sm">
                <p className="text-sm text-slate-500 font-bold uppercase tracking-wider mb-2">Deferred</p>
                <p className="text-5xl font-bold text-amber-500">{previewResult.deferredCount}</p>
              </div>
              <div className="bg-white border rounded-2xl p-6 text-center shadow-sm">
                <p className="text-sm text-slate-500 font-bold uppercase tracking-wider mb-2">Rejected</p>
                <p className="text-5xl font-bold text-destructive">{previewResult.rejectedCount}</p>
              </div>
            </div>

            {previewResult.learnerWarnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 shadow-sm">
                <h4 className="font-bold text-amber-800 flex items-center gap-2 mb-3 text-lg">
                  <AlertTriangle className="w-5 h-5" /> Learner Warnings
                </h4>
                <ul className="list-disc list-inside text-amber-700 space-y-2">
                  {previewResult.learnerWarnings.map((w, i) => (
                    <li key={i}>Match found for {w.code} (Existing ID: {w.learnerId})</li>
                  ))}
                </ul>
              </div>
            )}

            {previewResult.programs.filter(p => p.warnings.length > 0).length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 shadow-sm">
                <h4 className="font-bold text-amber-800 flex items-center gap-2 mb-3 text-lg">
                  <AlertTriangle className="w-5 h-5" /> Program Warnings
                </h4>
                <ul className="space-y-3">
                  {previewResult.programs.filter(p => p.warnings.length > 0).map((p, i) => (
                    <li key={i} className="flex flex-col gap-1.5">
                      <span className="font-semibold text-amber-900">
                        Program {p.index + 1}: {draft?.programs[p.index]?.proposed.name}
                      </span>
                      <div className="flex flex-wrap gap-2 ml-4">
                        {p.warnings.map((w, j) => (
                          <span key={j} className="bg-amber-200/60 text-amber-900 px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider">{w}</span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="bg-white border rounded-2xl p-6 flex items-center justify-between shadow-sm">
              <div className="space-y-1">
                <h4 className="font-bold text-foreground">Ready to commit</h4>
                <p className="text-sm text-muted-foreground">This action will use the confirmed learner record and create only approved programs.</p>
                {commitMutation.isError && (
                  <p className="text-sm text-destructive font-medium mt-2">{commitMutation.error?.message || "An error occurred during commit."}</p>
                )}
              </div>
              <div className="flex items-center gap-3">
                <Button variant="outline" onClick={() => setStep("review")} className="rounded-xl">Back to Edit</Button>
                <Button 
                  data-testid="button-commit-import"
                  size="lg"
                  onClick={handleCommit} 
                  disabled={commitMutation.isPending || previewResult.approvedCount === 0} 
                  className="bg-primary text-white rounded-xl gap-2 px-8"
                >
                  {commitMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirm & Import
                </Button>
              </div>
            </div>
          </div>
        )}

        {step === "success" && commitResult && (
          <div className="max-w-2xl mx-auto text-center space-y-8 py-16 animate-in zoom-in-95">
            <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto ring-8 ring-green-50">
              <CheckCircle2 className="w-12 h-12 text-green-600" />
            </div>
            
            <div className="space-y-2">
              <h2 className="text-3xl font-bold text-foreground">Import Complete</h2>
              <p className="text-muted-foreground">The approved programs have been imported successfully.</p>
            </div>
            
            <div className="bg-white border rounded-3xl p-8 text-left max-w-md mx-auto shadow-sm">
              <div className="space-y-6">
                <div className="flex justify-between items-center pb-4 border-b border-dashed">
                  <span className="text-slate-500 font-medium">Learner</span>
                  <span className="font-bold text-slate-800">{commitResult.createdLearner ? "Created New" : "Updated Existing"} (ID: {commitResult.learnerId})</span>
                </div>
                <div className="flex justify-between items-center pb-4 border-b border-dashed">
                  <span className="text-slate-500 font-medium">Programs Imported</span>
                  <span className="font-bold text-primary text-lg">{commitResult.approvedCount}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-500 font-medium">Batch ID</span>
                  <span className="font-mono text-xs font-bold bg-slate-100 px-3 py-1.5 rounded-lg text-slate-600">{commitResult.batchId}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-center gap-4 pt-6">
              <Link href={`/app/learners/${commitResult.learnerId}`}>
                <Button size="lg" className="gap-2 rounded-xl bg-primary text-white"><User className="w-4 h-4" /> View Learner Profile</Button>
              </Link>
              <Button size="lg" variant="outline" className="rounded-xl" onClick={() => {
                setDraft(null);
                setJsonInput("");
                setStep("input");
                setPreviewResult(null);
                setCommitResult(null);
                 setIdempotencyKey(crypto.randomUUID());
                setConfirmations({ identity: false, dateOfBirth: false, diagnosis: false, assignedBcba: false });
              }}>Import Another ITP</Button>
            </div>
          </div>
        )}

      </div>
    </AppLayout>
  );
}