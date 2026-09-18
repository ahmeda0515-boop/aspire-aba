import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api, type Learner, type TeamMember } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface LearnerCreateFormProps {
  onCreated: (learner: Learner) => void;
  onCancel?: () => void;
}

function validateDob(dob: string): string | null {
  if (!dob) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return "Date must be in YYYY-MM-DD format.";
  }
  const [year, month, day] = dob.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return "Please enter a valid date.";
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (date > today) return "Date of birth cannot be in the future.";
  const limit = new Date(today);
  limit.setFullYear(limit.getFullYear() - 30);
  if (date < limit) return "Date of birth cannot be more than 30 years ago.";
  return null;
}

function displayName(member: TeamMember) {
  return [member.firstName, member.lastName].filter(Boolean).join(" ")
    || member.email
    || `Team member ${member.id.slice(-6)}`;
}

export function LearnerCreateForm({
  onCreated,
  onCancel,
}: LearnerCreateFormProps) {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [form, setForm] = useState({
    name: "",
    dateOfBirth: "",
    diagnosis: "",
  });
  const [selectedTherapists, setSelectedTherapists] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);

  useEffect(() => {
    api.team
      .list()
      .then(({ members: teamMembers }) => {
        setMembers(teamMembers.filter((member) => member.status === "active"));
      })
      .catch(() => setMembers([]));
  }, []);

  const toggleTherapist = (id: string) => {
    setSelectedTherapists((current) =>
      current.includes(id)
        ? current.filter((memberId) => memberId !== id)
        : [...current, id],
    );
  };

  const handleCreate = async () => {
    if (!form.name.trim()) {
      setError("Name is required.");
      return;
    }
    const nextDobError = validateDob(form.dateOfBirth);
    if (nextDobError) {
      setDobError(nextDobError);
      return;
    }

    setSaving(true);
    setError(null);
    setDobError(null);
    try {
      const { learner } = await api.learners.create({
        name: form.name.trim(),
        ...(form.dateOfBirth && { dateOfBirth: form.dateOfBirth }),
        ...(form.diagnosis && { diagnosis: form.diagnosis.trim() }),
      });
      if (selectedTherapists.length > 0) {
        await api.assignments.set(learner.id, selectedTherapists);
      }
      onCreated(learner);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="learner-name">Full Name *</Label>
        <Input
          id="learner-name"
          autoFocus
          value={form.name}
          onChange={(event) =>
            setForm((current) => ({ ...current, name: event.target.value }))
          }
          placeholder="Learner's name"
          className="rounded-xl"
          onKeyDown={(event) => {
            if (event.key === "Enter") void handleCreate();
          }}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="learner-dob">Date of Birth</Label>
        <Input
          id="learner-dob"
          type="date"
          value={form.dateOfBirth}
          onChange={(event) => {
            setForm((current) => ({
              ...current,
              dateOfBirth: event.target.value,
            }));
            setDobError(null);
          }}
          className={`rounded-xl${dobError ? " border-destructive" : ""}`}
        />
        {dobError && <p className="text-xs text-destructive">{dobError}</p>}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="learner-diagnosis">Diagnosis</Label>
        <Input
          id="learner-diagnosis"
          value={form.diagnosis}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              diagnosis: event.target.value,
            }))
          }
          placeholder="e.g. Autism Spectrum Disorder"
          className="rounded-xl"
        />
      </div>

      {members.length > 0 && (
        <div className="space-y-1.5">
          <Label>Assign Therapists</Label>
          <div className="rounded-xl border border-border divide-y divide-border max-h-52 overflow-y-auto">
            {members.map((member) => {
              const name = displayName(member);
              const selected = selectedTherapists.includes(member.id);
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => toggleTherapist(member.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                    selected ? "bg-primary/5" : "hover:bg-slate-50"
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                      selected
                        ? "bg-primary border-primary"
                        : "border-border"
                    }`}
                  >
                    {selected && (
                      <svg
                        className="w-3 h-3 text-white"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                    )}
                  </div>
                  {member.profileImageUrl ? (
                    <img
                      src={member.profileImageUrl}
                      className="w-7 h-7 rounded-full object-cover shrink-0"
                      alt={name}
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <span className="text-primary font-bold text-xs">
                        {name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {name}
                    </p>
                    <p className="text-xs text-muted-foreground capitalize">
                      {member.role}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
          {selectedTherapists.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {selectedTherapists.length} therapist
              {selectedTherapists.length === 1 ? "" : "s"} selected
            </p>
          )}
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2 pt-1">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={saving}
            className="rounded-xl"
          >
            Cancel
          </Button>
        )}
        <Button
          type="button"
          onClick={() => void handleCreate()}
          disabled={saving}
          className="bg-primary text-white rounded-xl gap-2"
        >
          {saving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Adding…
            </>
          ) : (
            "Create Learner"
          )}
        </Button>
      </div>
    </div>
  );
}