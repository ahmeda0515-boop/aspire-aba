import { useState, useEffect, useRef, useCallback } from "react";
import { AppLayout } from "@/components/app/AppLayout";
import { api, type ClinicSettings } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/useAuth";
import { Building2, ImagePlus, Trash2, CheckCircle, Loader2, MailWarning } from "lucide-react";
import {
  getGetAuthorizationNotificationEmailReconciliationsQueryKey,
  getGetAuthorizationNotificationPreferencesQueryKey,
  getGetAuthorizationNotificationsQueryKey,
  useGetAuthorizationNotificationEmailReconciliations,
  useGetAuthorizationNotificationPreferences,
  useReconcileAuthorizationNotificationEmail,
  useUpdateAuthorizationNotificationPreferences,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";

export default function SettingsPage() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<ClinicSettings>({ clinicName: null, logoData: null });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clinicName, setClinicName] = useState("");
  const [logoData, setLogoData] = useState<string | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [digestHourDraft, setDigestHourDraft] = useState("8");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const load = useCallback(() => {
    api.settings.getClinic()
      .then((s) => {
        setSettings(s);
        setClinicName(s.clinicName ?? "");
        setLogoData(s.logoData ?? null);
        setLogoPreview(s.logoData ?? null);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Logo must be under 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      setLogoData(dataUrl);
      setLogoPreview(dataUrl);
      setError(null);
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setLogoData(null);
    setLogoPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.settings.updateClinic({
        clinicName: clinicName.trim() || null,
        logoData: logoData,
      });
      setSettings(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e: any) {
      setError(e?.message ?? "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const role = user?.role ?? "bcba";
  const canEdit = role === "admin" || role === "org_admin" || role === "bcba";
  const notificationPreferences = useGetAuthorizationNotificationPreferences({
    query: {
      queryKey: getGetAuthorizationNotificationPreferencesQueryKey(),
      enabled: canEdit,
    },
  });
  const updateNotificationPreferences = useUpdateAuthorizationNotificationPreferences({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetAuthorizationNotificationPreferencesQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetAuthorizationNotificationsQueryKey() });
      },
    },
  });
  const emailReconciliations = useGetAuthorizationNotificationEmailReconciliations({
    query: {
      queryKey: getGetAuthorizationNotificationEmailReconciliationsQueryKey(),
      enabled: canEdit,
      refetchInterval: 60_000,
    },
  });
  const reconcileEmail = useReconcileAuthorizationNotificationEmail({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: getGetAuthorizationNotificationEmailReconciliationsQueryKey(),
        });
      },
    },
  });

  const recordEmailOutcome = (
    id: number,
    outcome: "delivered" | "not_delivered",
  ) => {
    const explanation = outcome === "delivered"
      ? "Confirm that the provider accepted this email. This only records the outcome; it will not send another email."
      : "Confirm that the provider did not deliver this email. This only records the outcome; it will not send another email.";
    if (!window.confirm(explanation)) return;
    const note = window.prompt("Optional internal reconciliation note (cancel to continue without one):");
    reconcileEmail.mutate({
      outboxId: id,
      data: { outcome, ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}) },
    });
  };
  useEffect(() => {
    if (notificationPreferences.data) {
      setDigestHourDraft(String(notificationPreferences.data.dailyDigestHour));
    }
  }, [notificationPreferences.data?.dailyDigestHour]);

  if (loading) {
    return (
      <AppLayout title="Settings">
        <div className="space-y-3 max-w-xl">
          {[1, 2].map((i) => <div key={i} className="h-20 bg-white rounded-xl border animate-pulse" />)}
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout title="Settings">
      <div className="max-w-xl space-y-6">
        <div className="bg-white rounded-2xl border border-border p-6 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">Clinic Branding</h2>
              <p className="text-sm text-muted-foreground">Appears on exported PDF reports</p>
            </div>
          </div>

          {/* Clinic Name */}
          <div className="space-y-2">
            <Label htmlFor="clinic-name">Clinic Name</Label>
            <Input
              id="clinic-name"
              placeholder="e.g. Aspire ABA Clinic"
              value={clinicName}
              onChange={(e) => setClinicName(e.target.value)}
              disabled={!canEdit}
              className="rounded-xl"
            />
            <p className="text-xs text-muted-foreground">
              Replaces "Portia ABA Software" in VB-MAPP PDF headers.
            </p>
          </div>

          {/* Logo upload */}
          <div className="space-y-2">
            <Label>Clinic Logo <span className="text-muted-foreground font-normal">(optional)</span></Label>
            {logoPreview ? (
              <div className="flex items-center gap-4">
                <div className="w-24 h-16 rounded-xl border border-border bg-slate-50 flex items-center justify-center overflow-hidden p-2">
                  <img src={logoPreview} alt="Clinic logo" className="max-w-full max-h-full object-contain" />
                </div>
                {canEdit && (
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-xl gap-2"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="w-4 h-4" />
                      Replace
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-xl gap-2 text-destructive hover:text-destructive"
                      onClick={handleRemoveLogo}
                    >
                      <Trash2 className="w-4 h-4" />
                      Remove
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              canEdit && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-3 w-full px-4 py-5 rounded-xl border-2 border-dashed border-border hover:border-primary/40 hover:bg-slate-50 transition-colors text-left"
                >
                  <ImagePlus className="w-5 h-5 text-muted-foreground shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-foreground">Upload logo</p>
                    <p className="text-xs text-muted-foreground">PNG, JPG, WebP · max 2 MB</p>
                  </div>
                </button>
              )
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleLogoChange}
            />
          </div>

          {error && (
            <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>
          )}

          {canEdit && (
            <div className="flex items-center gap-3 pt-2">
              <Button
                onClick={handleSave}
                disabled={saving}
                className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {saving ? "Saving…" : "Save Settings"}
              </Button>
              {saved && (
                <span className="flex items-center gap-1.5 text-sm text-emerald-600 font-medium">
                  <CheckCircle className="w-4 h-4" />
                  Saved
                </span>
              )}
            </div>
          )}

          {!canEdit && (
            <p className="text-sm text-muted-foreground italic">
              Only BCBAs and administrators can update clinic settings.
            </p>
          )}
        </div>

        {canEdit && (
          <div
            className="bg-white rounded-2xl border border-border p-6 space-y-5"
            data-testid="authorization-notification-preferences"
          >
            <div>
              <h2 className="text-base font-semibold text-foreground">Urgent Authorization Notifications</h2>
              <p className="text-sm text-muted-foreground">
                Show authorization risks in Portia and optionally receive them by email.
              </p>
            </div>
            {notificationPreferences.isLoading ? (
              <div className="h-20 rounded-xl bg-slate-50 animate-pulse" />
            ) : notificationPreferences.data ? (
              <>
                <label className="flex items-center justify-between gap-4">
                  <span>
                    <span className="block text-sm font-medium">Enable notifications</span>
                    <span className="block text-xs text-muted-foreground">This preference applies only to your account.</span>
                  </span>
                  <input
                    type="checkbox"
                    data-testid="authorization-notifications-enabled"
                    checked={notificationPreferences.data.enabled}
                    onChange={(event) => updateNotificationPreferences.mutate({
                      data: { ...notificationPreferences.data!, enabled: event.target.checked },
                    })}
                    disabled={updateNotificationPreferences.isPending}
                    className="h-4 w-4 accent-primary"
                  />
                </label>
                <div className="space-y-2">
                  <Label htmlFor="authorization-notification-cadence">When to send</Label>
                  <select
                    id="authorization-notification-cadence"
                    data-testid="authorization-notification-cadence"
                    className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm"
                    value={notificationPreferences.data.cadence}
                    disabled={!notificationPreferences.data.enabled || updateNotificationPreferences.isPending}
                    onChange={(event) => updateNotificationPreferences.mutate({
                      data: {
                        ...notificationPreferences.data!,
                        cadence: event.target.value as "immediate" | "daily_digest",
                      },
                    })}
                  >
                    <option value="immediate">Immediately</option>
                    <option value="daily_digest">Daily digest</option>
                  </select>
                </div>
                <div className="border-t border-border pt-4 space-y-4">
                  <p className="text-sm font-medium">Email delivery</p>
                  <label className="flex items-center justify-between gap-4">
                    <span>
                      <span className="block text-sm">Immediate alert emails</span>
                      <span className="block text-xs text-muted-foreground">Email each new or changed urgent risk.</span>
                    </span>
                    <input
                      type="checkbox"
                      data-testid="authorization-immediate-email-enabled"
                      checked={notificationPreferences.data.immediateEmailEnabled}
                      onChange={(event) => updateNotificationPreferences.mutate({
                        data: { ...notificationPreferences.data!, immediateEmailEnabled: event.target.checked },
                      })}
                      disabled={!notificationPreferences.data.enabled || updateNotificationPreferences.isPending}
                      className="h-4 w-4 accent-primary"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-4">
                    <span>
                      <span className="block text-sm">Daily digest emails</span>
                      <span className="block text-xs text-muted-foreground">Email one summary per day at the hour below.</span>
                    </span>
                    <input
                      type="checkbox"
                      data-testid="authorization-daily-email-enabled"
                      checked={notificationPreferences.data.dailyDigestEmailEnabled}
                      onChange={(event) => updateNotificationPreferences.mutate({
                        data: { ...notificationPreferences.data!, dailyDigestEmailEnabled: event.target.checked },
                      })}
                      disabled={!notificationPreferences.data.enabled || updateNotificationPreferences.isPending}
                      className="h-4 w-4 accent-primary"
                    />
                  </label>
                </div>
                {(notificationPreferences.data.cadence === "daily_digest" ||
                  notificationPreferences.data.dailyDigestEmailEnabled) && (
                  <div className="space-y-2">
                    <Label htmlFor="authorization-digest-hour">Daily digest hour</Label>
                    <Input
                      id="authorization-digest-hour"
                      data-testid="authorization-digest-hour"
                      type="number"
                      min={0}
                      max={23}
                      value={digestHourDraft}
                      disabled={!notificationPreferences.data.enabled || updateNotificationPreferences.isPending}
                      onChange={(event) => setDigestHourDraft(event.target.value)}
                      onBlur={() => {
                        const dailyDigestHour = Number(digestHourDraft);
                        if (Number.isInteger(dailyDigestHour) && dailyDigestHour >= 0 && dailyDigestHour <= 23) {
                          if (dailyDigestHour !== notificationPreferences.data!.dailyDigestHour) {
                            updateNotificationPreferences.mutate({
                              data: { ...notificationPreferences.data!, dailyDigestHour },
                            });
                          }
                        } else {
                          setDigestHourDraft(String(notificationPreferences.data!.dailyDigestHour));
                        }
                      }}
                    />
                    <p className="text-xs text-muted-foreground">Hour in UTC (0–23). Changes save when you leave this field.</p>
                  </div>
                )}
                {updateNotificationPreferences.isError && (
                  <p className="text-sm text-destructive">Could not save notification preferences.</p>
                )}
              </>
            ) : (
              <p className="text-sm text-destructive">Could not load notification preferences.</p>
            )}
          </div>
        )}

        {canEdit && (
          <div
            className="bg-white rounded-2xl border border-border p-6 space-y-5"
            data-testid="authorization-email-reconciliation-queue"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 flex items-center justify-center shrink-0">
                <MailWarning className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-foreground">Email Delivery Reconciliation</h2>
                <p className="text-sm text-muted-foreground">
                  Verify emails whose provider outcome could not be confirmed. Recording an outcome never resends the email.
                </p>
              </div>
            </div>

            {emailReconciliations.isLoading ? (
              <div className="h-20 rounded-xl bg-slate-50 animate-pulse" />
            ) : emailReconciliations.isError ? (
              <p className="text-sm text-destructive">Could not load emails awaiting reconciliation.</p>
            ) : emailReconciliations.data?.reconciliations.length ? (
              <div className="space-y-3">
                {emailReconciliations.data.reconciliations.map((item) => (
                  <div key={item.id} className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-foreground">{item.recipient}</p>
                        <p className="text-xs text-muted-foreground">
                          Waiting {formatDistanceToNow(new Date(item.failedAt))} ·{" "}
                          {item.deliveryType === "daily_digest" ? "Daily digest" : "Immediate alert"} ·{" "}
                          {item.attemptCount} {item.attemptCount === 1 ? "attempt" : "attempts"}
                        </p>
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/80 border border-amber-100 px-3 py-2">
                      <p className="text-xs font-medium text-foreground">Last delivery error</p>
                      <p className="text-xs text-muted-foreground break-words">{item.lastError}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        className="rounded-xl"
                        disabled={reconcileEmail.isPending}
                        onClick={() => recordEmailOutcome(item.id, "delivered")}
                      >
                        Confirm delivered
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl"
                        disabled={reconcileEmail.isPending}
                        onClick={() => recordEmailOutcome(item.id, "not_delivered")}
                      >
                        Confirm not delivered
                      </Button>
                    </div>
                  </div>
                ))}
                {reconcileEmail.isError && (
                  <p className="text-sm text-destructive">Could not record the reconciliation outcome.</p>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-emerald-50 px-4 py-3">
                <p className="text-sm text-emerald-800">No authorization emails need reconciliation.</p>
              </div>
            )}
          </div>
        )}

        {/* Preview */}
        {(clinicName || logoPreview) && (
          <div className="bg-white rounded-2xl border border-border p-6 space-y-3">
            <p className="text-sm font-semibold text-foreground">PDF Header Preview</p>
            <div className="rounded-xl overflow-hidden border border-border">
              <div className="bg-blue-600 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {logoPreview && (
                    <div className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center overflow-hidden p-1 shrink-0">
                      <img src={logoPreview} alt="Logo" className="max-w-full max-h-full object-contain" />
                    </div>
                  )}
                  <div>
                    <p className="text-white font-bold text-sm">VB-MAPP Progress Report</p>
                    <p className="text-white/80 text-xs">{clinicName || "Your Clinic"}</p>
                  </div>
                </div>
                <p className="text-white/70 text-xs shrink-0">Learner Name</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
