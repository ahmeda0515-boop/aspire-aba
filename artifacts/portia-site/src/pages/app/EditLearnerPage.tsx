import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, PREFERRED_LANGUAGE_LABELS, type Learner, type PreferredLanguage } from "@/lib/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Save, Loader2, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Props { learnerId: string }

const PROFILE_FIELDS = [
  "guardianName", "guardianRelationship", "guardianPhone", "guardianEmail", "preferredLanguage",
  "maMemberId", "primaryPayer", "secondaryPayer", "secondaryMemberId",
  "cmdeDate", "cmdeProvider", "itpEffectiveDate", "consentSignedDate",
] as const;
type ProfileField = (typeof PROFILE_FIELDS)[number];
const PAYER_FIELDS: readonly ProfileField[] = ["maMemberId", "primaryPayer", "secondaryPayer", "secondaryMemberId"];
const emptyProfile = Object.fromEntries(PROFILE_FIELDS.map((field) => [field, ""])) as Record<ProfileField, string>;

function ProfileSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-border pt-5">
      <legend className="text-sm font-bold text-foreground">{title}</legend>
      {hint && <p className="text-xs text-muted-foreground -mt-1">{hint}</p>}
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function ProfileInput({ id, label, value, onChange, type = "text", placeholder }: {
  id: ProfileField;
  label: string;
  value: string;
  onChange: (field: ProfileField, value: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-semibold">{label}</Label>
      <Input id={id} type={type} value={value} placeholder={placeholder}
        onChange={(e) => onChange(id, e.target.value)} className="rounded-xl" />
    </div>
  );
}

export default function EditLearnerPage({ learnerId }: Props) {
  const id = parseInt(learnerId, 10);
  const [, navigate] = useLocation();
  const [learner, setLearner] = useState<Learner | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState({ name: "", dateOfBirth: "", diagnosis: "", notes: "" });
  const [profile, setProfile] = useState<Record<ProfileField, string>>(emptyProfile);
  const [hasPayerAccess, setHasPayerAccess] = useState(false);

  const load = useCallback(() => {
    api.learners.get(id)
      .then((d) => {
        setLearner(d.learner);
        setForm({
          name: d.learner.name,
          dateOfBirth: d.learner.dateOfBirth ?? "",
          diagnosis: d.learner.diagnosis ?? "",
          notes: d.learner.notes ?? "",
        });
        setProfile(Object.fromEntries(
          PROFILE_FIELDS.map((field) => [field, (d.learner[field] as string | null | undefined) ?? ""]),
        ) as Record<ProfileField, string>);
        // Payer fields are only sent to BCBAs and administrators.
        setHasPayerAccess("maMemberId" in d.learner);
      })
      .catch(() => navigate("/app/learners"))
      .finally(() => setLoading(false));
  }, [id, navigate]);

  useEffect(() => { load(); }, [load]);

  const setField = (field: ProfileField, value: string) => setProfile((current) => ({ ...current, [field]: value }));

  const validateDob = (dob: string): string | null => {
    if (!dob) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return "Date must be in YYYY-MM-DD format.";
    const [year, month, day] = dob.split("-").map(Number);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
      return "Please enter a valid date.";
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (d > today) return "Date of birth cannot be in the future.";
    const limit = new Date(today);
    limit.setFullYear(limit.getFullYear() - 30);
    if (d < limit) return "Date of birth cannot be more than 30 years ago.";
    return null;
  };

  const handleSave = async () => {
    if (!form.name.trim()) { setError("Name is required."); return; }
    const dobErr = validateDob(form.dateOfBirth);
    if (dobErr) { setDobError(dobErr); return; }
    setSaving(true); setError(null); setDobError(null);
    try {
      await api.learners.update(id, {
        name: form.name.trim(),
        dateOfBirth: form.dateOfBirth || null,
        diagnosis: form.diagnosis.trim() || null,
        notes: form.notes.trim() || null,
        ...Object.fromEntries(
          PROFILE_FIELDS
            .filter((field) => hasPayerAccess || !PAYER_FIELDS.includes(field))
            .map((field) => [field, profile[field].trim() || null]),
        ),
      });
      navigate(`/app/learners/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await api.learners.delete(id).catch(() => {});
    navigate("/app/learners");
  };

  return (
    <AppLayout title={learner?.name ?? "Edit Learner"} backHref={`/app/learners/${id}`}>
      <div className="max-w-2xl mx-auto">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => <div key={i} className="h-16 bg-white rounded-xl border animate-pulse" />)}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="name" className="text-sm font-semibold">Full Name *</Label>
              <Input id="name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="rounded-xl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dob" className="text-sm font-semibold">Date of Birth</Label>
              <Input id="dob" type="date" value={form.dateOfBirth}
                onChange={(e) => { setForm((f) => ({ ...f, dateOfBirth: e.target.value })); setDobError(null); }}
                className={`rounded-xl max-w-xs${dobError ? " border-destructive" : ""}`} />
              {dobError && <p className="text-xs text-destructive">{dobError}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dx" className="text-sm font-semibold">Diagnosis</Label>
              <Input id="dx" value={form.diagnosis} onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))} className="rounded-xl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="notes" className="text-sm font-semibold">Clinical Notes</Label>
              <Textarea id="notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="General notes about this learner…" className="rounded-xl min-h-[100px] resize-y text-sm" />
            </div>

            <ProfileSection title="Guardian">
              <ProfileInput id="guardianName" label="Guardian name" value={profile.guardianName} onChange={setField} />
              <ProfileInput id="guardianRelationship" label="Relationship" placeholder="Mother, father, foster parent…" value={profile.guardianRelationship} onChange={setField} />
              <ProfileInput id="guardianPhone" label="Phone" type="tel" value={profile.guardianPhone} onChange={setField} />
              <ProfileInput id="guardianEmail" label="Email" type="email" value={profile.guardianEmail} onChange={setField} />
              <div className="space-y-1.5">
                <Label className="text-sm font-semibold">Preferred language</Label>
                <Select
                  value={profile.preferredLanguage || "none"}
                  onValueChange={(value) => setField("preferredLanguage", value === "none" ? "" : value)}
                >
                  <SelectTrigger className="rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not set</SelectItem>
                    {(Object.keys(PREFERRED_LANGUAGE_LABELS) as PreferredLanguage[]).map((language) => (
                      <SelectItem key={language} value={language}>{PREFERRED_LANGUAGE_LABELS[language]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </ProfileSection>

            {hasPayerAccess && (
              <ProfileSection title="Insurance" hint="Used on the billing worksheet. Hidden from RBTs.">
                <ProfileInput id="maMemberId" label="MA member ID" value={profile.maMemberId} onChange={setField} />
                <ProfileInput id="primaryPayer" label="Primary payer" placeholder="MN Medical Assistance, UCare, Medica…" value={profile.primaryPayer} onChange={setField} />
                <ProfileInput id="secondaryPayer" label="Secondary payer" value={profile.secondaryPayer} onChange={setField} />
                <ProfileInput id="secondaryMemberId" label="Secondary member ID" value={profile.secondaryMemberId} onChange={setField} />
              </ProfileSection>
            )}

            <ProfileSection title="EIDBI compliance" hint="Due dates are worked out from these: CMDE every 3 years, ITP progress review every 6 months.">
              <ProfileInput id="cmdeDate" label="Most recent CMDE" type="date" value={profile.cmdeDate} onChange={setField} />
              <ProfileInput id="cmdeProvider" label="CMDE provider" value={profile.cmdeProvider} onChange={setField} />
              <ProfileInput id="itpEffectiveDate" label="ITP effective or last review date" type="date" value={profile.itpEffectiveDate} onChange={setField} />
              <ProfileInput id="consentSignedDate" label="Consent signed" type="date" value={profile.consentSignedDate} onChange={setField} />
            </ProfileSection>

            {error && <div className="bg-destructive/10 text-destructive text-sm rounded-xl px-4 py-3">{error}</div>}

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <Button variant="ghost" onClick={() => setConfirmDelete(true)}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl gap-2">
                <Trash2 className="w-4 h-4" /> Delete Learner
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => navigate(`/app/learners/${id}`)} className="rounded-xl">Cancel</Button>
                <Button onClick={handleSave} disabled={saving} className="bg-primary text-white rounded-xl gap-2">
                  {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : <><Save className="w-4 h-4" /> Save</>}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {learner?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this learner and all their session notes, VB-MAPP assessments, and programs. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
