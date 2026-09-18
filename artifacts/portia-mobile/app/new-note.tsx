import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { getListLearnerNotesQueryKey } from '@workspace/api-client-react';
import { api, type Appointment, type Program } from '@/lib/api';
import { queueNote, isNetworkError } from '@/lib/offlineQueue';
import { useOfflineSync } from '@/contexts/OfflineSyncContext';
import { useAuth } from '@/contexts/AuthContext';

function todayISO(): string {
  return new Date().toISOString().split('T')[0];
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
  required = false,
  colors,
  keyboardType = 'default',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  multiline?: boolean;
  required?: boolean;
  colors: ReturnType<typeof useColors>;
  keyboardType?: 'default' | 'number-pad';
}) {
  return (
    <View style={f.field}>
      <View style={f.labelRow}>
        <Text style={[f.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
          {label}
        </Text>
        {required && <Text style={[f.required, { color: colors.destructive }]}>*</Text>}
      </View>
      <TextInput
        style={[
          f.input,
          multiline && f.inputMultiline,
          {
            backgroundColor: colors.input,
            borderColor: colors.border,
            color: colors.foreground,
            fontFamily: 'Inter_400Regular',
          },
        ]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground + 'aa'}
        multiline={multiline}
        numberOfLines={multiline ? 5 : 1}
        textAlignVertical={multiline ? 'top' : 'center'}
        returnKeyType={multiline ? 'default' : 'next'}
        keyboardType={keyboardType}
      />
    </View>
  );
}

type SaveState = 'idle' | 'saving' | 'queued';

export default function NewNoteScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { learnerId } = useLocalSearchParams<{ learnerId: string }>();
  const learnerIdNum = parseInt(learnerId ?? '0', 10);
  const { refreshPendingCount } = useOfflineSync();
  const { user } = useAuth();
  const isBt = user?.role === 'rbt' || user?.role === 'bt';

  const [sessionDate, setSessionDate] = useState(todayISO());
  const [content, setContent] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');
  const [billingCode, setBillingCode] = useState('');
  const [targetsAddressed, setTargetsAddressed] = useState('');
  const [nextSteps, setNextSteps] = useState('');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramIds, setSelectedProgramIds] = useState<number[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [appointmentId, setAppointmentId] = useState<number | null>(null);
  const [programData, setProgramData] = useState<Record<number, { correct: string; incorrect: string; prompted: string; notes: string }>>({});
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savingMode, setSavingMode] = useState<'draft' | 'submit' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.programs.list(learnerIdNum)
      .then(({ programs: available }) => { if (active) setPrograms(available.filter((program) => program.status === 'active')); })
      .catch(() => { /* the server will still validate any submitted IDs */ });
    return () => { active = false; };
  }, [learnerIdNum]);

  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) return;
    const day = new Date(`${sessionDate}T00:00:00.000Z`);
    const from = new Date(day);
    from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(day);
    to.setUTCDate(to.getUTCDate() + 2);
    api.appointments.listForLearner(learnerIdNum, {
      from: from.toISOString(),
      to: to.toISOString(),
    }).then(({ appointments: available }) => {
      setAppointments(available.filter((appointment) => appointment.status !== 'cancelled'));
    }).catch(() => setAppointments([]));
  }, [learnerIdNum, sessionDate]);

  function updateProgramData(
    programId: number,
    field: 'correct' | 'incorrect' | 'prompted' | 'notes',
    value: string,
  ) {
    setProgramData((current) => {
      const previous = current[programId] ?? { correct: '', incorrect: '', prompted: '', notes: '' };
      return { ...current, [programId]: { ...previous, [field]: value } };
    });
  }

  async function handleSave(mode: 'draft' | 'submit') {
    if (!sessionDate.trim()) {
      Alert.alert('Required', 'Please enter a session date.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate.trim())) {
      Alert.alert('Invalid Date', 'Please use YYYY-MM-DD format (e.g. ' + todayISO() + ')');
      return;
    }
    const duration = durationMinutes.trim() ? Number(durationMinutes) : undefined;
    if (duration !== undefined && (!Number.isInteger(duration) || duration <= 0)) {
      Alert.alert('Invalid Duration', 'Duration must be a positive whole number of minutes.');
      return;
    }
    const normalizedBillingCode = billingCode.trim();
    if (billingCode.length > 0 && !normalizedBillingCode) {
      Alert.alert('Invalid Billing Code', 'Billing code cannot be blank.');
      return;
    }
    if (duration !== undefined && !normalizedBillingCode) {
      Alert.alert('Billing Code Required', 'Record a billing code when recording session duration.');
      return;
    }
    const isSubmit = mode === 'submit';
    if (isSubmit && isBt && selectedProgramIds.length === 0) {
      setError('Before submitting: select every learner program worked on during this session.');
      return;
    }
    if (isSubmit && isBt) {
      const missing = selectedProgramIds.filter((id) => {
        const data = programData[id];
        if (!data) return true;
        const values = [data.correct, data.incorrect, data.prompted].map((v) => v.trim());
        return values.some((v) => v === '' || !/^\d+$/.test(v) || Number(v) < 0);
      });
      if (missing.length > 0) {
        setError('Before submitting: enter actual correct, incorrect, and prompted counts for every selected program. Do not estimate or fabricate data.');
        return;
      }
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSavingMode(mode);
    setError(null);
    try {
      const notePayload = {
        sessionDate: sessionDate.trim(),
        content: content.trim() || undefined,
        durationMinutes: duration,
        billingCodes: normalizedBillingCode ? [normalizedBillingCode] : undefined,
        targetsAddressed: targetsAddressed.trim() || undefined,
        nextSteps: nextSteps.trim() || undefined,
        programIds: selectedProgramIds,
        appointmentId,
        status: 'draft' as const,
      };
      const { note } = await api.notes.create(learnerIdNum, notePayload);
      if (isSubmit && isBt) {
        // Trials are only created from the explicit counts entered above.
        for (const programId of selectedProgramIds) {
          const data = programData[programId];
          if (!data) continue;
          await api.programs.trials.create(learnerIdNum, programId, {
            sessionDate: sessionDate.trim(),
            correct: Number(data.correct),
            incorrect: Number(data.incorrect),
            prompted: Number(data.prompted),
            ...(data.notes.trim() ? { notes: data.notes.trim() } : {}),
          }, `session-note-${note.id}-${programId}`);
        }
        await api.notes.submit(learnerIdNum, note.id);
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      queryClient.invalidateQueries({ queryKey: getListLearnerNotesQueryKey(learnerIdNum) });
      router.back();
    } catch (err) {
      if (!isSubmit && isNetworkError(err)) {
        try {
          await queueNote(learnerIdNum, notePayloadForQueue());
          await refreshPendingCount();
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setSaveState('queued');
        } catch {
          setError('Could not save the draft locally. Please try again.');
        }
      } else {
        setError((err as Error).message || 'Failed to save the note. Please try again.');
      }
    } finally {
      setSavingMode(null);
    }
  }

  function notePayloadForQueue() {
    return {
      sessionDate: sessionDate.trim(),
      content: content.trim() || undefined,
      durationMinutes: durationMinutes.trim() ? Number(durationMinutes) : undefined,
      billingCodes: billingCode.trim() ? [billingCode.trim()] : undefined,
      targetsAddressed: targetsAddressed.trim() || undefined,
      nextSteps: nextSteps.trim() || undefined,
      programIds: selectedProgramIds,
      appointmentId,
      status: 'draft' as const,
    };
  }

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // ── Offline-queued confirmation screen ────────────────────────────────────
  if (saveState === 'queued') {
    return (
      <View style={[f.container, { backgroundColor: colors.background }]}>
        <View style={[f.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
          <View style={f.headerBtn} />
          <Text style={[f.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            New Session Note
          </Text>
          <Pressable style={f.headerBtn} onPress={() => router.back()}>
            <Text style={[f.cancelText, { color: colors.primary, fontFamily: 'Inter_600SemiBold' }]}>
              Done
            </Text>
          </Pressable>
        </View>

        <View style={f.queuedContainer}>
          <View style={[f.queuedCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="wifi.slash" size={40} tintColor={colors.mutedForeground} />
            ) : (
              <Feather name="wifi-off" size={40} color={colors.mutedForeground} />
            )}
            <Text style={[f.queuedTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              Saved offline
            </Text>
            <Text style={[f.queuedBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              Your note has been saved to this device and will sync automatically when you're back online.
            </Text>

            <View style={[f.queuedBanner, { backgroundColor: colors.primary + '15', borderColor: colors.primary + '40' }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="arrow.triangle.2.circlepath" size={14} tintColor={colors.primary} />
              ) : (
                <Feather name="refresh-cw" size={14} color={colors.primary} />
              )}
              <Text style={[f.queuedBannerText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
                Saved offline – will sync when connected
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  // ── Normal form ───────────────────────────────────────────────────────────
  return (
    <View style={[f.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[f.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
        <Pressable style={f.headerBtn} onPress={() => router.back()} disabled={savingMode !== null}>
          <Text style={[f.cancelText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Cancel
          </Text>
        </Pressable>

        <Text style={[f.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
          New Session Note
        </Text>

        <Pressable
          style={[
            f.headerBtn,
            f.saveBtn,
            { backgroundColor: colors.primary },
            savingMode !== null && { opacity: 0.6 },
          ]}
          onPress={() => handleSave('draft')}
          disabled={savingMode !== null}
        >
          {savingMode === 'draft' ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={[f.saveText, { fontFamily: 'Inter_600SemiBold' }]}>Save Draft</Text>
          )}
        </Pressable>
      </View>

      {/* Form */}
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={[f.form, { paddingBottom: bottomPad + 48 }]}
        showsVerticalScrollIndicator={false}
      >
        <Field
          label="Session Date"
          value={sessionDate}
          onChange={setSessionDate}
          placeholder={`YYYY-MM-DD  (today: ${todayISO()})`}
          required
          colors={colors}
        />

        <View style={f.field}>
          <Text style={[f.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
            APPOINTMENT (OPTIONAL)
          </Text>
          <Pressable
            onPress={() => setAppointmentId(null)}
            style={[
              f.appointmentOption,
              {
                backgroundColor: appointmentId === null ? colors.primary + '12' : colors.input,
                borderColor: appointmentId === null ? colors.primary : colors.border,
              },
            ]}
          >
            <Text style={[f.appointmentOptionText, { color: appointmentId === null ? colors.primary : colors.foreground, fontFamily: 'Inter_500Medium' }]}>
              No appointment linked
            </Text>
          </Pressable>
          {appointments.map((appointment) => {
            const selected = appointmentId === Number(appointment.id);
            return (
              <Pressable
                key={appointment.id}
                onPress={() => setAppointmentId(Number(appointment.id))}
                style={[
                  f.appointmentOption,
                  {
                    backgroundColor: selected ? colors.primary + '12' : colors.input,
                    borderColor: selected ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text style={[f.appointmentOptionText, { color: selected ? colors.primary : colors.foreground, fontFamily: 'Inter_500Medium' }]}>
                  {new Date(appointment.startsAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {appointment.title}
                </Text>
              </Pressable>
            );
          })}
          <Text style={[f.appointmentHint, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            The server validates the learner/provider appointment and records lateness only when the note is submitted.
          </Text>
        </View>

        <View style={[f.programSection, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Text style={[f.sectionTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            Programs Worked On
          </Text>
          <Text style={[f.sectionBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            {isBt
              ? 'Select each learner program worked on. Drafts can be saved without this information.'
              : 'Optional: select learner programs addressed in this session.'}
          </Text>
          {programs.length === 0 ? (
            <Text style={[f.sectionBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              No active programs are available for this learner.
            </Text>
          ) : programs.map((program) => {
            const selected = selectedProgramIds.includes(program.id);
            return (
              <View key={program.id}>
                <Pressable
                  onPress={() => setSelectedProgramIds((current) =>
                    selected ? current.filter((id) => id !== program.id) : [...current, program.id],
                  )}
                  style={[f.programRow, { borderColor: colors.border, backgroundColor: selected ? colors.primary + '12' : colors.background }]}
                >
                  <Feather name={selected ? 'check-square' : 'square'} size={18} color={selected ? colors.primary : colors.mutedForeground} />
                  <Text style={[f.programName, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>{program.name}</Text>
                </Pressable>
                {selected && isBt && (
                  <View style={[f.dataCard, { backgroundColor: colors.muted, borderColor: colors.border }]}>
                    <Text style={[f.sectionBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                      Actual counts for this session (required to submit)
                    </Text>
                    <View style={f.countRow}>
                      {(['correct', 'incorrect', 'prompted'] as const).map((field) => (
                        <View key={field} style={f.countField}>
                          <Text style={[f.countLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>{field}</Text>
                          <TextInput
                            style={[f.countInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.input, fontFamily: 'Inter_400Regular' }]}
                            value={programData[program.id]?.[field] ?? ''}
                            onChangeText={(value) => updateProgramData(program.id, field, value)}
                            keyboardType="number-pad"
                            placeholder="Observed"
                            placeholderTextColor={colors.mutedForeground + 'aa'}
                          />
                        </View>
                      ))}
                    </View>
                    <TextInput
                      style={[f.dataNoteInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.input, fontFamily: 'Inter_400Regular' }]}
                      value={programData[program.id]?.notes ?? ''}
                      onChangeText={(value) => updateProgramData(program.id, 'notes', value)}
                      placeholder="Optional factual context"
                      placeholderTextColor={colors.mutedForeground + 'aa'}
                    />
                  </View>
                )}
              </View>
            );
          })}
        </View>
        <Field
          label="Duration (minutes)"
          value={durationMinutes}
          onChange={setDurationMinutes}
          placeholder="e.g. 60"
          keyboardType="number-pad"
          colors={colors}
        />
        <Field
          label="Service / Billing Code"
          value={billingCode}
          onChange={setBillingCode}
          placeholder="e.g. 97153"
          colors={colors}
        />
        <Field
          label="Session Notes"
          value={content}
          onChange={setContent}
          placeholder="What happened in this session? Observations, progress, behaviors…"
          multiline
          colors={colors}
        />
        <Field
          label="Targets Addressed"
          value={targetsAddressed}
          onChange={setTargetsAddressed}
          placeholder="Which ABA targets were worked on?"
          multiline
          colors={colors}
        />
        <Field
          label="Next Steps"
          value={nextSteps}
          onChange={setNextSteps}
          placeholder="What should happen in the next session?"
          multiline
          colors={colors}
        />

        {error && (
          <View style={[f.tip, { backgroundColor: colors.destructive + '12', borderColor: colors.destructive + '50' }]}>
            <Feather name="alert-circle" size={14} color={colors.destructive} />
            <Text style={[f.tipText, { color: colors.destructive, fontFamily: 'Inter_500Medium' }]}>{error}</Text>
          </View>
        )}

        <Pressable
          style={[f.submitBtn, { backgroundColor: colors.primary }, savingMode !== null && { opacity: 0.6 }]}
          onPress={() => handleSave('submit')}
          disabled={savingMode !== null}
        >
          {savingMode === 'submit' ? <ActivityIndicator color="#fff" /> : (
            <Text style={[f.submitText, { fontFamily: 'Inter_600SemiBold' }]}>Submit Note</Text>
          )}
        </Pressable>

        {/* Tip */}
        <View style={[f.tip, { backgroundColor: colors.muted, borderColor: colors.border }]}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="info.circle" size={14} tintColor={colors.mutedForeground} />
          ) : (
            <Feather name="info" size={14} color={colors.mutedForeground} />
          )}
          <Text style={[f.tipText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Save Draft preserves incomplete work. {isBt ? 'Submit Note is only available after actual program data is recorded for every selected program.' : 'Submit Note records this note for review.'}
          </Text>
        </View>
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const f = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerBtn: { minWidth: 64, height: 36, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: 15 },
  headerTitle: { fontSize: 16 },
  saveBtn: { borderRadius: 10, paddingHorizontal: 16 },
  saveText: { color: '#ffffff', fontSize: 15 },
  form: { paddingHorizontal: 16, paddingTop: 20, gap: 16 },
  programSection: { gap: 10, padding: 14, borderRadius: 14, borderWidth: 1 },
  sectionTitle: { fontSize: 15 },
  sectionBody: { fontSize: 12, lineHeight: 17 },
  programRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 10, borderWidth: 1 },
  programName: { flex: 1, fontSize: 14 },
  dataCard: { gap: 9, padding: 10, borderBottomLeftRadius: 10, borderBottomRightRadius: 10, borderWidth: 1, borderTopWidth: 0 },
  countRow: { flexDirection: 'row', gap: 8 },
  countField: { flex: 1, gap: 4 },
  countLabel: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 },
  countInput: { minHeight: 42, borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, fontSize: 13 },
  dataNoteInput: { minHeight: 42, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, fontSize: 13 },
  field: { gap: 6 },
  appointmentOption: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  appointmentOptionText: { fontSize: 13 },
  appointmentHint: { fontSize: 12, lineHeight: 17 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  label: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  required: { fontSize: 14, lineHeight: 16 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    minHeight: 46,
  },
  inputMultiline: { minHeight: 108, paddingTop: 12 },
  tip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  tipText: { flex: 1, fontSize: 12, lineHeight: 16 },
  submitBtn: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#ffffff', fontSize: 15 },

  // Queued state
  queuedContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  queuedCard: {
    width: '100%',
    alignItems: 'center',
    gap: 12,
    padding: 28,
    borderRadius: 20,
    borderWidth: 1,
  },
  queuedTitle: { fontSize: 20, marginTop: 4 },
  queuedBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 4,
  },
  queuedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  queuedBannerText: { fontSize: 13 },
});
