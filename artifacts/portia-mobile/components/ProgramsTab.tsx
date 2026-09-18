/**
 * ProgramsTab — lists a learner's programs with sparklines and trial data entry.
 * Used in the learner detail screen on the "Programs" tab.
 *
 * Offline support:
 *  When a trial save fails due to a network error the trial is queued in
 *  AsyncStorage via offlineTrialQueue.  A banner at the top of the list shows
 *  how many trials are pending sync.  When connectivity is restored and the
 *  OfflineSyncContext syncs those trials, the sparklines refresh automatically.
 */
import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import Svg, { Polyline, Circle, Line } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { api, type Program, type ProgramTrial, type CreateTrialInput, type UpdateTrialInput } from '@/lib/api';
import { queueTrial, removePendingTrial } from '@/lib/offlineTrialQueue';
import { isNetworkError } from '@/lib/offlineQueue';
import { useOfflineSync } from '@/contexts/OfflineSyncContext';

// ─── Helpers ────────────────────────────────────────────────────────────────

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

function pctCorrect(t: ProgramTrial): number {
  const total = t.correct + t.incorrect + t.prompted;
  if (total === 0) return 0;
  return Math.round((t.correct / total) * 100);
}

/** Parse "80% correct over 3 sessions" → { pct: 80, sessions: 3 } */
function parseMastery(criteria: string | null): { pct: number; sessions: number } | null {
  if (!criteria) return null;
  const m = criteria.match(/(\d+)\s*%.*?(\d+)\s*(?:consecutive\s*)?sessions?/i);
  if (!m) return null;
  return { pct: parseInt(m[1], 10), sessions: parseInt(m[2], 10) };
}

// ─── Status badge ───────────────────────────────────────────────────────────

function StatusBadge({ status, colors }: { status: string; colors: ReturnType<typeof useColors> }) {
  const lower = status.toLowerCase();
  const bg =
    lower === 'active' ? '#f0fdf4' :
    lower === 'mastered' ? colors.primary + '20' :
    lower === 'on hold' ? '#fff7ed' :
    lower === 'discontinued' ? '#fef2f2' :
    colors.muted;
  const fg =
    lower === 'active' ? '#166534' :
    lower === 'mastered' ? colors.primary :
    lower === 'on hold' ? '#c2410c' :
    lower === 'discontinued' ? '#991b1b' :
    colors.mutedForeground;
  return (
    <View style={[bs.badge, { backgroundColor: bg }]}>
      <Text style={[bs.badgeText, { color: fg, fontFamily: 'Inter_500Medium' }]}>
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </Text>
    </View>
  );
}

// ─── Sparkline ──────────────────────────────────────────────────────────────

const SPARK_W = 80;
const SPARK_H = 32;

function Sparkline({
  trials,
  masteryPct,
  masterySessions,
  masteryCriteria,
  colors,
}: {
  trials: ProgramTrial[];
  masteryPct: number | null;
  masterySessions: number | null;
  masteryCriteria: string | null;
  colors: ReturnType<typeof useColors>;
}) {
  const recent = trials.slice(-7); // last 7 sessions
  if (recent.length < 2) {
    return (
      <View style={[sk.empty, { backgroundColor: colors.muted }]}>
        <Text style={[sk.emptyText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          {trials.length === 1 ? '1 session' : 'No data'}
        </Text>
      </View>
    );
  }

  const vals = recent.map(pctCorrect);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const range = Math.max(maxV - minV, 10); // min range of 10 to avoid flat line

  const pad = 4;
  const usableW = SPARK_W - pad * 2;
  const usableH = SPARK_H - pad * 2;

  const pts = vals.map((v, i) => {
    const x = pad + (i / (vals.length - 1)) * usableW;
    const y = pad + (1 - (v - minV) / range) * usableH;
    return `${x},${y}`;
  });

  // Prefer structured fields; fall back to free-text parser for older records.
  const masteryGoalPct =
    masteryPct !== null && masteryPct !== undefined
      ? masteryPct
      : (parseMastery(masteryCriteria)?.pct ?? null);

  let masteryY: number | null = null;
  if (masteryGoalPct !== null) {
    const clampedPct = Math.max(minV, Math.min(maxV, masteryGoalPct));
    masteryY = pad + (1 - (clampedPct - minV) / range) * usableH;
  }

  const lastVal = vals[vals.length - 1];
  const lastColor =
    lastVal >= 80 ? '#10b981' :
    lastVal >= 60 ? '#f59e0b' :
    '#ef4444';

  const lastX = pad + usableW;
  const lastY = pad + (1 - (lastVal - minV) / range) * usableH;

  return (
    <View style={sk.wrap}>
      <Svg width={SPARK_W} height={SPARK_H}>
        {masteryY !== null && (
          <Line
            x1={pad} y1={masteryY} x2={SPARK_W - pad} y2={masteryY}
            stroke="#10b981" strokeWidth={1} strokeDasharray="3,2" opacity={0.6}
          />
        )}
        <Polyline
          points={pts.join(' ')}
          fill="none"
          stroke={colors.primary}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <Circle cx={lastX} cy={lastY} r={3} fill={lastColor} />
      </Svg>
      <Text style={[sk.pct, { color: lastColor, fontFamily: 'Inter_600SemiBold' }]}>
        {lastVal}%
      </Text>
    </View>
  );
}

// ─── Pending-trial sync banner ───────────────────────────────────────────────

function PendingTrialBanner({
  count,
  isSyncing,
  onSync,
  colors,
}: {
  count: number;
  isSyncing: boolean;
  onSync: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  if (count === 0) return null;
  return (
    <Pressable
      style={[pb.banner, { backgroundColor: '#fffbeb', borderColor: '#fde68a' }]}
      onPress={onSync}
      accessibilityRole="button"
      accessibilityLabel={`${count} trial${count !== 1 ? 's' : ''} pending sync. Tap to retry.`}
    >
      <View style={pb.row}>
        {isSyncing ? (
          <ActivityIndicator size="small" color="#d97706" />
        ) : (
          Platform.OS === 'ios' ? (
            <SymbolView name="icloud.and.arrow.up" size={15} tintColor="#d97706" />
          ) : (
            <Feather name="upload-cloud" size={15} color="#d97706" />
          )
        )}
        <Text style={[pb.text, { fontFamily: 'Inter_500Medium' }]}>
          {count} trial{count !== 1 ? 's' : ''} saved offline
          {isSyncing ? ' — syncing…' : ' — tap to sync'}
        </Text>
      </View>
    </Pressable>
  );
}

// ─── Record Data Modal ──────────────────────────────────────────────────────

type TrialFormState = {
  sessionDate: string;
  correct: string;
  incorrect: string;
  prompted: string;
  notes: string;
};

function RecordDataModal({
  visible,
  program,
  editingTrial,
  onClose,
  onSaved,
  onQueuedOffline,
  colors,
}: {
  visible: boolean;
  program: Program | null;
  /** When set, the modal pre-fills the form and calls PATCH instead of POST. */
  editingTrial?: ProgramTrial | null;
  onClose: () => void;
  onSaved: (programId: number, trial: ProgramTrial, updatedProgram: Program) => void;
  /** Called when a new trial couldn't reach the server and was queued locally. */
  onQueuedOffline: (programId: number) => void;
  colors: ReturnType<typeof useColors>;
}) {
  const insets = useSafeAreaInsets();
  const { refreshPendingCount } = useOfflineSync();

  const [form, setForm] = useState<TrialFormState>({
    sessionDate: todayISO(),
    correct: '',
    incorrect: '',
    prompted: '',
    notes: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  const isEditing = !!editingTrial;

  // Reset or pre-fill form when modal opens
  useEffect(() => {
    if (visible) {
      if (editingTrial) {
        setForm({
          sessionDate: editingTrial.sessionDate,
          correct: String(editingTrial.correct),
          incorrect: String(editingTrial.incorrect),
          prompted: String(editingTrial.prompted),
          notes: editingTrial.notes ?? '',
        });
      } else {
        setForm({ sessionDate: todayISO(), correct: '', incorrect: '', prompted: '', notes: '' });
      }
      setError(null);
      setSaving(false);
      setSavedOffline(false);
    }
  }, [visible, editingTrial]);

  const set = (key: keyof TrialFormState) => (val: string) =>
    setForm(f => ({ ...f, [key]: val }));

  async function handleSave() {
    if (!program) return;
    if (!form.sessionDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
      setError('Enter a valid date (YYYY-MM-DD).');
      return;
    }
    const correct = parseInt(form.correct || '0', 10);
    const incorrect = parseInt(form.incorrect || '0', 10);
    const prompted = parseInt(form.prompted || '0', 10);
    if ([correct, incorrect, prompted].some(v => isNaN(v) || v < 0)) {
      setError('Counts must be non-negative whole numbers.');
      return;
    }
    if (correct + incorrect + prompted === 0) {
      setError('At least one trial count must be greater than 0.');
      return;
    }
    setSaving(true);
    setError(null);

    if (isEditing && editingTrial) {
      // Edit mode — no offline queue; edits go directly to server
      try {
        const payload: UpdateTrialInput = {
          sessionDate: form.sessionDate,
          correct,
          incorrect,
          prompted,
          notes: form.notes.trim() || null,
        };
        const { trial, program: updatedProgram } = await api.programs.trials.update(
          program.learnerId,
          program.id,
          editingTrial.id,
          payload,
        );
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onSaved(program.id, trial, updatedProgram);
        onClose();
      } catch (e) {
        setError((e as Error).message ?? 'Failed to save. Please try again.');
      } finally {
        setSaving(false);
      }
      return;
    }

    // Create mode — queue before submit so the trial survives an app kill mid-flight
    const payload: CreateTrialInput = {
      sessionDate: form.sessionDate,
      correct,
      incorrect,
      prompted,
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };

    const queued = await queueTrial(program.learnerId, program.id, payload);
    await refreshPendingCount();

    try {
      const { trial, program: updatedProgram } = await api.programs.trials.create(
        program.learnerId,
        program.id,
        payload,
        queued.idempotencyKey,
      );
      // Submitted successfully — remove from queue
      await removePendingTrial(queued.id);
      await refreshPendingCount();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSaved(program.id, trial, updatedProgram);
      onClose();
    } catch (e) {
      if (isNetworkError(e)) {
        // No connectivity — leave in queue for background sync
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setSavedOffline(true);
        onQueuedOffline(program.id);
        onClose();
      } else {
        // Server error (validation, auth, etc.) — remove from queue and show error
        await removePendingTrial(queued.id);
        await refreshPendingCount();
        setError((e as Error).message ?? 'Failed to save. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[rd.sheet, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Handle */}
        <View style={[rd.handle, { backgroundColor: colors.border }]} />

        {/* Header */}
        <View style={[rd.header, { borderBottomColor: colors.border }]}>
          <Pressable style={rd.headerBtn} onPress={onClose} hitSlop={8}>
            <Text style={[rd.cancelText, { color: colors.primary, fontFamily: 'Inter_400Regular' }]}>
              Cancel
            </Text>
          </Pressable>
          <View style={rd.headerCenter}>
            <Text style={[rd.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              {isEditing ? 'Edit Session' : 'Record Data'}
            </Text>
            {program ? (
              <Text style={[rd.headerSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                {program.name}
              </Text>
            ) : null}
          </View>
          <Pressable
            style={[rd.headerBtn, rd.saveBtn, { backgroundColor: colors.primary }, saving && { opacity: 0.6 }]}
            onPress={handleSave}
            disabled={saving}
            hitSlop={8}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={[rd.saveText, { fontFamily: 'Inter_600SemiBold' }]}>Save</Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          style={rd.body}
          contentContainerStyle={[rd.bodyContent, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Session date */}
          <View style={rd.fieldWrap}>
            <Text style={[rd.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
              SESSION DATE
            </Text>
            <TextInput
              style={[rd.input, { backgroundColor: colors.muted, color: colors.foreground, borderColor: colors.border, fontFamily: 'Inter_400Regular' }]}
              value={form.sessionDate}
              onChangeText={set('sessionDate')}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="numbers-and-punctuation"
              returnKeyType="next"
            />
          </View>

          {/* Counts row */}
          <View style={rd.countsRow}>
            {([
              { key: 'correct' as const, label: 'Correct ✓', accent: '#10b981' },
              { key: 'incorrect' as const, label: 'Incorrect ✗', accent: '#ef4444' },
              { key: 'prompted' as const, label: 'Prompted P', accent: '#f59e0b' },
            ] as const).map(({ key, label, accent }) => (
              <View key={key} style={rd.countWrap}>
                <Text style={[rd.countLabel, { color: accent, fontFamily: 'Inter_500Medium' }]}>
                  {label}
                </Text>
                <TextInput
                  style={[
                    rd.countInput,
                    {
                      backgroundColor: colors.muted,
                      color: colors.foreground,
                      borderColor: colors.border,
                      fontFamily: 'Inter_600SemiBold',
                    },
                  ]}
                  value={form[key]}
                  onChangeText={set(key)}
                  placeholder="0"
                  placeholderTextColor={colors.mutedForeground}
                  keyboardType="number-pad"
                  returnKeyType="next"
                  maxLength={4}
                  textAlign="center"
                />
              </View>
            ))}
          </View>

          {/* Mastery goal hint */}
          {(() => {
            const goalPct = program?.masteryPct ?? parseMastery(program?.masteryCriteria ?? null)?.pct ?? null;
            const goalSessions = program?.masterySessions ?? parseMastery(program?.masteryCriteria ?? null)?.sessions ?? null;
            const goalLabel =
              goalPct !== null && goalSessions !== null
                ? `Goal: ${goalPct}% correct for ${goalSessions} session${goalSessions !== 1 ? 's' : ''}`
                : goalPct !== null
                ? `Goal: ${goalPct}% correct`
                : program?.masteryCriteria ?? null;
            return goalLabel ? (
              <View style={[rd.masteryHint, { backgroundColor: colors.primary + '10', borderColor: colors.primary + '30' }]}>
                {Platform.OS === 'ios' ? (
                  <SymbolView name="target" size={14} tintColor={colors.primary} />
                ) : (
                  <Feather name="target" size={14} color={colors.primary} />
                )}
                <Text style={[rd.masteryHintText, { color: colors.primary, fontFamily: 'Inter_400Regular' }]}>
                  {goalLabel}
                </Text>
              </View>
            ) : null;
          })()}

          {/* Notes */}
          <View style={rd.fieldWrap}>
            <Text style={[rd.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
              NOTES (OPTIONAL)
            </Text>
            <TextInput
              style={[
                rd.input,
                rd.inputMultiline,
                { backgroundColor: colors.muted, color: colors.foreground, borderColor: colors.border, fontFamily: 'Inter_400Regular' },
              ]}
              value={form.notes}
              onChangeText={set('notes')}
              placeholder="Any observations or comments…"
              placeholderTextColor={colors.mutedForeground}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
          </View>

          {error ? (
            <View style={[rd.errorBox, { backgroundColor: '#fef2f2', borderColor: '#fecaca' }]}>
              <Feather name="alert-circle" size={14} color="#ef4444" />
              <Text style={[rd.errorText, { color: '#ef4444', fontFamily: 'Inter_400Regular' }]}>
                {error}
              </Text>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function TrialRow({
  trial,
  colors,
  canEdit,
  onEdit,
  onDelete,
}: {
  trial: ProgramTrial;
  colors: ReturnType<typeof useColors>;
  /** True when the current user is allowed to edit/delete this trial */
  canEdit: boolean;
  onEdit: (trial: ProgramTrial) => void;
  onDelete: (trial: ProgramTrial) => void;
}) {
  const pct = pctCorrect(trial);
  const pctColor =
    pct >= 80 ? '#10b981' :
    pct >= 60 ? '#f59e0b' :
    '#ef4444';

  return (
    <View style={[tr.row, { borderTopColor: colors.border }]}>
      <View style={tr.info}>
        <Text style={[tr.date, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
          {trial.sessionDate}
        </Text>
        <Text style={[tr.counts, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          ✓{trial.correct} ✗{trial.incorrect} P{trial.prompted}
        </Text>
      </View>
      <Text style={[tr.pct, { color: pctColor, fontFamily: 'Inter_600SemiBold' }]}>
        {pct}%
      </Text>
      {canEdit ? (
        <>
          <Pressable
            style={({ pressed }) => [tr.iconBtn, pressed && { opacity: 0.5 }]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onEdit(trial);
            }}
            hitSlop={8}
          >
            <Feather name="edit-2" size={14} color={colors.mutedForeground} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [tr.iconBtn, pressed && { opacity: 0.5 }]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onDelete(trial);
            }}
            hitSlop={8}
          >
            <Feather name="trash-2" size={14} color="#ef4444" />
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

function SessionHistoryPanel({
  trials,
  masteryCriteria,
  colors,
  currentUserId,
  privileged,
  onEdit,
  onDelete,
}: {
  trials: ProgramTrial[];
  masteryCriteria: string | null;
  colors: ReturnType<typeof useColors>;
  currentUserId: string;
  privileged: boolean;
  onEdit: (trial: ProgramTrial) => void;
  onDelete: (trial: ProgramTrial) => void;
}) {
  const mastery = parseMastery(masteryCriteria);
  const reversed = [...trials].reverse();

  if (trials.length === 0) {
    return (
      <View style={[sh.emptyWrap, { backgroundColor: colors.muted }]}>
        <Text style={[sh.emptyText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          No sessions recorded yet
        </Text>
      </View>
    );
  }

  return (
    <View style={sh.wrap}>
      {/* Header */}
      <View style={sh.headerRow}>
        <Text style={[sh.headerLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
          SESSION HISTORY · {trials.length} session{trials.length !== 1 ? 's' : ''}
        </Text>
      </View>

      {/* Rows — ScrollView so the list doesn't fight with the outer FlatList */}
      <ScrollView
        nestedScrollEnabled
        style={sh.scroll}
        showsVerticalScrollIndicator={false}
      >
        {reversed.map((t, idx) => {
          const total = t.correct + t.incorrect + t.prompted;
          const pct = total > 0 ? Math.round((t.correct / total) * 100) : 0;
          const metMastery = mastery != null && pct >= mastery.pct;
          const pctColor =
            pct >= 80 ? '#10b981' :
            pct >= 60 ? '#f59e0b' :
            '#ef4444';
          const canEdit = privileged || t.therapistId === currentUserId;

          // Format date: "YYYY-MM-DD" → "Aug 14"
          let dateLabel = t.sessionDate;
          try {
            const [y, m, d] = t.sessionDate.split('-').map(Number);
            const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
            dateLabel = `${months[m - 1]} ${d}, ${y}`;
          } catch {}

          return (
            <View
              key={t.id}
              style={[
                sh.row,
                {
                  backgroundColor: metMastery
                    ? '#f0fdf4'
                    : idx % 2 === 0
                    ? colors.card
                    : colors.muted + '60',
                  borderColor: metMastery ? '#bbf7d0' : colors.border,
                },
              ]}
            >
              {/* Date + mastery star */}
              <View style={sh.dateCell}>
                {metMastery && (
                  <Text style={sh.star}>★</Text>
                )}
                <Text style={[sh.date, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
                  {dateLabel}
                </Text>
              </View>

              {/* Trial counts */}
              <View style={sh.countsRow}>
                <Text style={[sh.countBadge, { color: '#10b981', fontFamily: 'Inter_500Medium' }]}>
                  ✓ {t.correct}
                </Text>
                <Text style={[sh.countBadge, { color: '#ef4444', fontFamily: 'Inter_500Medium' }]}>
                  ✗ {t.incorrect}
                </Text>
                <Text style={[sh.countBadge, { color: '#f59e0b', fontFamily: 'Inter_500Medium' }]}>
                  P {t.prompted}
                </Text>
              </View>

              {/* % correct */}
              <Text style={[sh.pct, { color: pctColor, fontFamily: 'Inter_700Bold' }]}>
                {pct}%
              </Text>

              {/* Edit / delete actions */}
              {canEdit && (
                <View style={sh.actions}>
                  <Pressable
                    onPress={() => onEdit(t)}
                    hitSlop={8}
                    accessibilityLabel="Edit session"
                  >
                    <Feather name="edit-2" size={14} color={colors.primary} />
                  </Pressable>
                  <Pressable
                    onPress={() => onDelete(t)}
                    hitSlop={8}
                    accessibilityLabel="Delete session"
                    style={{ marginLeft: 10 }}
                  >
                    <Feather name="trash-2" size={14} color="#ef4444" />
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>

      {/* Mastery legend */}
      {mastery && (
        <View style={[sh.legend, { borderTopColor: colors.border }]}>
          <Text style={sh.legendStar}>★</Text>
          <Text style={[sh.legendText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Sessions at or above {mastery.pct}% mastery target
          </Text>
        </View>
      )}
    </View>
  );
}
function ProgramCard({
  program,
  trials,
  trialsLoading,
  expanded,
  colors,
  currentUserId,
  privileged,
  onRecordData,
  onToggleExpand,
  onEditTrial,
  onDeleteTrial,
}: {
  program: Program;
  trials: ProgramTrial[] | undefined;
  trialsLoading: boolean;
  expanded: boolean;
  colors: ReturnType<typeof useColors>;
  /** Clerk user ID of the signed-in user */
  currentUserId: string;
  /** True when user is admin or BCBA (can edit any trial) */
  privileged: boolean;
  onRecordData: (program: Program) => void;
  onToggleExpand: (programId: number) => void;
  onEditTrial: (program: Program, trial: ProgramTrial) => void;
  onDeleteTrial: (program: Program, trial: ProgramTrial) => void;
}) {
  const hasTrials = trials && trials.length > 0;

  return (
    <View style={[pc.card, { backgroundColor: colors.card, borderColor: expanded ? colors.primary + '60' : colors.border }]}>
      {/* Top row — tappable to expand/collapse */}
      <Pressable
        style={pc.topRow}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onToggleExpand(program.id);
        }}
        accessibilityRole="button"
        accessibilityLabel={expanded ? `Collapse ${program.name} history` : `Expand ${program.name} history`}
      >
        <View style={pc.nameWrap}>
          <Text style={[pc.name, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]} numberOfLines={1}>
            {program.name}
          </Text>
          <StatusBadge status={program.status} colors={colors} />
        </View>

        <View style={pc.rightCluster}>
          {/* Sparkline or loading */}
          <View style={pc.sparkWrap}>
            {trialsLoading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : hasTrials ? (
              <Sparkline
                trials={trials!}
                masteryPct={program.masteryPct ?? null}
                masterySessions={program.masterySessions ?? null}
                masteryCriteria={program.masteryCriteria}
                colors={colors}
              />
            ) : (
              <View style={[sk.empty, { backgroundColor: colors.muted }]}>
                <Text style={[sk.emptyText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                  No data
                </Text>
              </View>
            )}
          </View>

          {/* Chevron */}
          {hasTrials || trialsLoading ? (
            <Feather
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.mutedForeground}
            />
          ) : null}
        </View>
      </Pressable>

      {/* Meta row */}
      {(program.domain || program.phase || program.promptLevel) ? (
        <Text style={[pc.meta, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
          {[program.domain, program.phase ? `Phase: ${program.phase}` : null, program.promptLevel ?? null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      ) : null}

      {/* Target description */}
      {program.targetDescription ? (
        <Text style={[pc.desc, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>
          {program.targetDescription}
        </Text>
      ) : null}

      {/* Session count + mastery goal */}
      {(() => {
        const goalPct = program.masteryPct ?? parseMastery(program.masteryCriteria)?.pct ?? null;
        const goalSessions = program.masterySessions ?? parseMastery(program.masteryCriteria)?.sessions ?? null;
        const goalLabel =
          goalPct !== null && goalSessions !== null
            ? `Goal: ${goalPct}% correct for ${goalSessions} session${goalSessions !== 1 ? 's' : ''}`
            : goalPct !== null
            ? `Goal: ${goalPct}% correct`
            : program.masteryCriteria ?? null;
        return (hasTrials || goalLabel) ? (
          <View style={[pc.infoRow, { borderTopColor: colors.border }]}>
            {hasTrials ? (
              <Text style={[pc.infoText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                {trials!.length} session{trials!.length !== 1 ? 's' : ''} recorded
              </Text>
            ) : null}
            {goalLabel ? (
              <Text style={[pc.infoText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                🎯 {goalLabel}
              </Text>
            ) : null}
          </View>
        ) : null;
      })()}

      {/* Record Data button */}
      {program.status !== 'mastered' && program.status !== 'discontinued' ? (
        <Pressable
          style={({ pressed }) => [
            pc.recordBtn,
            { backgroundColor: colors.primary + (pressed ? 'dd' : ''), borderColor: colors.primary },
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onRecordData(program);
          }}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="plus.circle.fill" size={15} tintColor="#ffffff" />
          ) : (
            <Feather name="plus-circle" size={15} color="#ffffff" />
          )}
          <Text style={[pc.recordBtnText, { fontFamily: 'Inter_600SemiBold' }]}>Record Data</Text>
        </Pressable>
      ) : (
        <View style={[pc.masteredBanner, { backgroundColor: colors.primary + '12', borderColor: colors.primary + '30' }]}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="checkmark.seal.fill" size={14} tintColor={colors.primary} />
          ) : (
            <Feather name="award" size={14} color={colors.primary} />
          )}
          <Text style={[pc.masteredText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
            {program.status === 'mastered' ? 'Mastered' : 'Discontinued'}
            {program.masteredDate ? ` · ${program.masteredDate}` : ''}
          </Text>
        </View>
      )}

      {/* Expanded session history with edit/delete actions */}
      {expanded && (
        <View style={[pc.historyContainer, { borderTopColor: colors.border }]}>
          {trialsLoading ? (
            <View style={pc.historyLoading}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[pc.historyLoadingText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                Loading sessions…
              </Text>
            </View>
          ) : (
            <SessionHistoryPanel
              trials={trials ?? []}
              masteryCriteria={program.masteryCriteria}
              colors={colors}
              currentUserId={currentUserId}
              privileged={privileged}
              onEdit={trial => onEditTrial(program, trial)}
              onDelete={trial => onDeleteTrial(program, trial)}
            />
          )}
        </View>
      )}
    </View>
  );
}

// ─── Main ProgramsTab ────────────────────────────────────────────────────────

export function ProgramsTab({ learnerId }: { learnerId: number }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const currentUserId = user?.id ?? '';
  const privileged = isPrivileged(user?.role ?? '');
  const { pendingTrialCount, isSyncing, syncNow } = useOfflineSync();

  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Map of programId → trials (undefined = not yet loaded)
  const [trialsMap, setTrialsMap] = useState<Record<number, ProgramTrial[]>>({});
  const [trialsLoading, setTrialsLoading] = useState<Record<number, boolean>>({});

  const [expandedId, setExpandedId] = useState<number | null>(null);

  const [modalProgram, setModalProgram] = useState<Program | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingTrial, setEditingTrial] = useState<ProgramTrial | null>(null);

  // Track the previous pending trial count so we know when a sync has cleared items
  const prevTrialCountRef = useRef(pendingTrialCount);

  const loadPrograms = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const { programs: data } = await api.programs.list(learnerId);
      setPrograms(data);
      // Kick off trial fetches for all programs in parallel
      if (data.length > 0) {
        setTrialsLoading(Object.fromEntries(data.map(p => [p.id, true])));
        const results = await Promise.allSettled(
          data.map(p => api.programs.trials.list(learnerId, p.id)),
        );
        const map: Record<number, ProgramTrial[]> = {};
        results.forEach((r, i) => {
          map[data[i].id] = r.status === 'fulfilled' ? r.value.trials : [];
        });
        setTrialsMap(map);
        setTrialsLoading({});
      }
    } catch {
      setPrograms([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [learnerId]);

  useEffect(() => { loadPrograms(); }, [loadPrograms]);

  // When queued trials finish syncing (count drops), refresh all sparklines
  useEffect(() => {
    if (prevTrialCountRef.current > 0 && pendingTrialCount < prevTrialCountRef.current) {
      loadPrograms(false);
    }
    prevTrialCountRef.current = pendingTrialCount;
  }, [pendingTrialCount, loadPrograms]);

  const handleToggleExpand = useCallback((programId: number) => {
    setExpandedId(prev => (prev === programId ? null : programId));
  }, []);

  const refreshTrials = useCallback((programId: number, updatedProgram?: Program) => {
    setTrialsLoading(prev => ({ ...prev, [programId]: true }));
    api.programs.trials.list(learnerId, programId)
      .then(({ trials }) => setTrialsMap(prev => ({ ...prev, [programId]: trials })))
      .catch(() => {})
      .finally(() => setTrialsLoading(prev => ({ ...prev, [programId]: false })));
    if (updatedProgram) {
      setPrograms(prev => prev.map(p => p.id === updatedProgram.id ? updatedProgram : p));
    }
  }, [learnerId]);

  const handleRecordData = (program: Program) => {
    setEditingTrial(null);
    setModalProgram(program);
    setModalVisible(true);
  };

  const handleEditTrial = useCallback((program: Program, trial: ProgramTrial) => {
    setModalProgram(program);
    setEditingTrial(trial);
    setModalVisible(true);
  }, []);

  const handleDeleteTrial = useCallback((program: Program, trial: ProgramTrial) => {
    const pct = pctCorrect(trial);
    Alert.alert(
      'Delete Session?',
      `Remove the session from ${trial.sessionDate} (${pct}% correct)?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.programs.trials.delete(learnerId, program.id, trial.id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              refreshTrials(program.id);
            } catch (e) {
              Alert.alert('Error', (e as Error).message ?? 'Failed to delete session.');
            }
          },
        },
      ],
    );
  }, [learnerId, refreshTrials]);

  const handleTrialSaved = useCallback(
    (programId: number, _trial: ProgramTrial, updatedProgram: Program) => {
      refreshTrials(programId, updatedProgram);
    },
    [refreshTrials],
  );

  /** Called when a trial was queued offline — no sparkline data yet */
  const handleQueuedOffline = useCallback((_programId: number) => {
    // No sparkline update yet; the banner shows the pending count.
    // Sparklines refresh when the trial syncs (handled by the pendingTrialCount effect above).
  }, []);

  const handleModalClose = () => {
    setModalVisible(false);
    setEditingTrial(null);
  };

  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  if (loading) {
    return (
      <View style={tab.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  return (
    <>
      <FlatList
        data={programs}
        keyExtractor={item => String(item.id)}
        renderItem={({ item }) => (
          <ProgramCard
            program={item}
            trials={trialsMap[item.id]}
            trialsLoading={!!trialsLoading[item.id]}
            expanded={expandedId === item.id}
            colors={colors}
            currentUserId={currentUserId}
            privileged={privileged}
            onRecordData={handleRecordData}
            onToggleExpand={handleToggleExpand}
            onEditTrial={handleEditTrial}
            onDeleteTrial={handleDeleteTrial}
          />
        )}
        contentContainerStyle={[
          tab.list,
          programs.length === 0 && tab.listEmpty,
          { paddingBottom: bottomPad + 40 },
        ]}
        scrollEnabled={programs.length > 0}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadPrograms(true)}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        ListHeaderComponent={
          <PendingTrialBanner
            count={pendingTrialCount}
            isSyncing={isSyncing}
            onSync={syncNow}
            colors={colors}
          />
        }
        ListEmptyComponent={
          <View style={tab.empty}>
            <View style={[tab.emptyIcon, { backgroundColor: colors.muted }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="checklist" size={26} tintColor={colors.mutedForeground} />
              ) : (
                <Feather name="clipboard" size={26} color={colors.mutedForeground} />
              )}
            </View>
            <Text style={[tab.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              No programs yet
            </Text>
            <Text style={[tab.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              Programs are created from the web app by your BCBA.
            </Text>
          </View>
        }
      />

      <RecordDataModal
        visible={modalVisible}
        program={modalProgram}
        editingTrial={editingTrial}
        onClose={handleModalClose}
        onSaved={handleTrialSaved}
        onQueuedOffline={handleQueuedOffline}
        colors={colors}
      />
    </>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const bs = StyleSheet.create({
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  badgeText: { fontSize: 11 },
});

const sk = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  empty: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  emptyText: { fontSize: 10 },
  pct: { fontSize: 13, minWidth: 32, textAlign: 'right' },
});

const tr = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, marginTop: 0, borderTopWidth: StyleSheet.hairlineWidth },
  info: { flex: 1, gap: 1 },
  date: { fontSize: 13 },
  counts: { fontSize: 11 },
  pct: { fontSize: 13, minWidth: 36, textAlign: 'right' },
  iconBtn: { padding: 4 },
});
const pb = StyleSheet.create({
  banner: {
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { fontSize: 13, color: '#92400e', flex: 1 },
});

const pc = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 8 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  nameWrap: { flex: 1, gap: 4 },
  name: { fontSize: 15 },
  rightCluster: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sparkWrap: { alignItems: 'center', justifyContent: 'center', minWidth: SPARK_W + 36, height: SPARK_H + 4 },
  meta: { fontSize: 12 },
  desc: { fontSize: 13, lineHeight: 18 },
  infoRow: { flexDirection: 'column', gap: 2, paddingTop: 8, marginTop: 2, borderTopWidth: 1 },
  infoText: { fontSize: 11 },
  trialsSection: { gap: 0, paddingTop: 8, marginTop: 2, borderTopWidth: 1 },
  trialsSectionTitle: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 },
  recordBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    marginTop: 2,
  },
  recordBtnText: { color: '#ffffff', fontSize: 14 },
  masteredBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 2,
  },
  masteredText: { fontSize: 13 },
  historyContainer: {
    marginTop: 4,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  historyLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    gap: 8,
  },
  historyLoadingText: { fontSize: 13 },
});

const sh = StyleSheet.create({
  wrap: { gap: 0 },
  headerRow: { marginBottom: 6 },
  headerLabel: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.8 },
  scroll: { maxHeight: 280 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 4,
    gap: 8,
  },
  dateCell: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 90 },
  star: { fontSize: 11, color: '#10b981' },
  date: { fontSize: 12 },
  countsRow: { flex: 1, flexDirection: 'row', gap: 10 },
  countBadge: { fontSize: 12 },
  pct: { fontSize: 13, minWidth: 38, textAlign: 'right' },
  actions: { flexDirection: 'row', alignItems: 'center', marginLeft: 4 },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 20, borderRadius: 10 },
  emptyText: { fontSize: 13 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 8, marginTop: 4, borderTopWidth: 1 },
  legendStar: { fontSize: 11, color: '#10b981' },
  legendText: { fontSize: 11 },
});
const rd = StyleSheet.create({
  sheet: { flex: 1 },
  handle: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 10, marginBottom: 4 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  headerBtn: { minWidth: 72 },
  headerCenter: { flex: 1, alignItems: 'center', gap: 2 },
  headerTitle: { fontSize: 17 },
  headerSub: { fontSize: 12 },
  cancelText: { fontSize: 16 },
  saveBtn: { alignItems: 'flex-end', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20 },
  saveText: { color: '#fff', fontSize: 15 },
  body: { flex: 1 },
  bodyContent: { padding: 20, gap: 20 },
  fieldWrap: { gap: 6 },
  label: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.7 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  inputMultiline: { minHeight: 80, paddingTop: 12 },
  countsRow: { flexDirection: 'row', gap: 10 },
  countWrap: { flex: 1, gap: 6, alignItems: 'center' },
  countLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, textAlign: 'center' },
  countInput: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 14,
    fontSize: 26,
    textAlign: 'center',
  },
  masteryHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  masteryHintText: { flex: 1, fontSize: 13, lineHeight: 18 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorText: { flex: 1, fontSize: 13 },
});

const tab = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: 16, paddingTop: 4, gap: 10 },
  listEmpty: { flex: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 17 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
});
