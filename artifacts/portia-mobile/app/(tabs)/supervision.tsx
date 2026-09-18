import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { api, qk, type EidbiTherapistSummary, type CreateSupervisionInput } from '@/lib/api';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function currentMonthRange(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return { start: `${y}-${m}-01`, end: `${y}-${m}-${lastDay}` };
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function displayName(t: EidbiTherapistSummary['therapist']): string {
  if (t.firstName || t.lastName) return [t.firstName, t.lastName].filter(Boolean).join(' ');
  return t.email ?? 'Unknown';
}

function initials(t: EidbiTherapistSummary['therapist']): string {
  const name = displayName(t);
  return name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
}

function formatMonth(): string {
  return new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// ─── Compliance progress bar ──────────────────────────────────────────────────

function ComplianceBar({
  supHours,
  requiredSupHours,
  compliant,
  colors,
}: {
  supHours: number;
  requiredSupHours: number;
  compliant: boolean;
  colors: ReturnType<typeof useColors>;
}) {
  const pct = requiredSupHours > 0 ? Math.min(supHours / requiredSupHours, 1) : 1;
  const barColor = compliant ? '#16a34a' : pct >= 0.7 ? '#d97706' : colors.destructive;
  return (
    <View style={pb.wrap}>
      <View style={[pb.track, { backgroundColor: colors.muted }]}>
        <View style={[pb.fill, { width: `${Math.round(pct * 100)}%`, backgroundColor: barColor }]} />
      </View>
    </View>
  );
}
const pb = StyleSheet.create({
  wrap: { marginTop: 8 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
});

// ─── Practitioner card ────────────────────────────────────────────────────────

function PractitionerCard({
  item,
  onLog,
  colors,
}: {
  item: EidbiTherapistSummary;
  onLog: (item: EidbiTherapistSummary) => void;
  colors: ReturnType<typeof useColors>;
}) {
  const name = displayName(item.therapist);
  const ini = initials(item.therapist);
  const supPct =
    item.requiredSupHours > 0
      ? Math.round((item.supHours / item.requiredSupHours) * 100)
      : 100;

  return (
    <Pressable
      style={({ pressed }) => [
        card.wrap,
        { backgroundColor: colors.card, borderColor: colors.border },
        pressed && { opacity: 0.82, transform: [{ scale: 0.99 }] },
      ]}
      onPress={() => onLog(item)}
    >
      <View style={card.top}>
        <View style={[card.avatar, { backgroundColor: colors.primary + '1A' }]}>
          <Text style={[card.avatarText, { color: colors.primary, fontFamily: 'Inter_700Bold' }]}>
            {ini}
          </Text>
        </View>

        <View style={card.info}>
          <Text style={[card.name, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            {name}
          </Text>
          <Text style={[card.sub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            {item.supHours.toFixed(1)} / {item.requiredSupHours.toFixed(1)} hrs required
          </Text>
        </View>

        <View style={[card.badge, { backgroundColor: item.compliant ? '#dcfce7' : '#fee2e2' }]}>
          <Text style={[card.badgeText, { color: item.compliant ? '#166534' : '#991b1b', fontFamily: 'Inter_600SemiBold' }]}>
            {item.compliant ? 'OK' : `−${item.shortfallHours.toFixed(1)}h`}
          </Text>
        </View>
      </View>

      <ComplianceBar
        supHours={item.supHours}
        requiredSupHours={item.requiredSupHours}
        compliant={item.compliant}
        colors={colors}
      />

      <View style={card.footer}>
        <Text style={[card.footerText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          {item.directHours.toFixed(1)} direct hrs · {supPct}% supervised · Tap to log
        </Text>
        {Platform.OS === 'ios' ? (
          <SymbolView name="plus.circle" size={16} tintColor={colors.primary} />
        ) : (
          <Feather name="plus-circle" size={15} color={colors.primary} />
        )}
      </View>
    </Pressable>
  );
}
const card = StyleSheet.create({
  wrap: { padding: 14, borderRadius: 16, borderWidth: 1, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15 },
  info: { flex: 1, gap: 2 },
  name: { fontSize: 15 },
  sub: { fontSize: 12 },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 20 },
  badgeText: { fontSize: 11 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  footerText: { fontSize: 11 },
});

// ─── Log session modal ────────────────────────────────────────────────────────

const SUPERVISION_TYPES = [
  { value: 'individual', label: 'Individual' },
  { value: 'group', label: 'Group' },
  { value: 'telehealth', label: 'Telehealth' },
];

function LogSessionModal({
  practitioner,
  visible,
  onClose,
  onSubmit,
}: {
  practitioner: EidbiTherapistSummary | null;
  visible: boolean;
  onClose: () => void;
  onSubmit: (data: CreateSupervisionInput) => Promise<void>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [date, setDate] = useState(todayIso());
  const [durationHours, setDurationHours] = useState('1');
  const [durationMins, setDurationMins] = useState('0');
  const [supType, setSupType] = useState('individual');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  function reset() {
    setDate(todayIso());
    setDurationHours('1');
    setDurationMins('0');
    setSupType('individual');
    setNotes('');
    setSaving(false);
  }

  async function handleSave() {
    const h = parseInt(durationHours, 10) || 0;
    const m = parseInt(durationMins, 10) || 0;
    const totalMins = h * 60 + m;
    if (!date.match(/^\d{4}-\d{2}-\d{2}$/)) {
      Alert.alert('Invalid date', 'Enter a date in YYYY-MM-DD format.');
      return;
    }
    if (totalMins <= 0) {
      Alert.alert('Duration required', 'Enter a duration greater than 0 minutes.');
      return;
    }
    if (!practitioner) return;
    setSaving(true);
    try {
      await onSubmit({
        superviseeId: practitioner.therapist.id,
        supervisionDate: date,
        durationMinutes: totalMins,
        supervisionType: supType,
        notes: notes.trim() || undefined,
      });
      reset();
      onClose();
    } catch (e: any) {
      setSaving(false);
      Alert.alert('Error', e?.message ?? 'Failed to log session. Please try again.');
    }
  }

  if (!practitioner) return null;

  const name = displayName(practitioner.therapist);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[modal.container, { backgroundColor: colors.background }]}>
        {/* Header */}
        <View style={[modal.header, { borderBottomColor: colors.border, paddingTop: insets.top + 16 }]}>
          <Pressable style={modal.cancelBtn} onPress={() => { reset(); onClose(); }}>
            <Text style={[modal.cancelText, { color: colors.primary, fontFamily: 'Inter_400Regular' }]}>Cancel</Text>
          </Pressable>
          <Text style={[modal.title, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
            Log Supervision
          </Text>
          <Pressable
            style={[modal.saveBtn, { backgroundColor: colors.primary }, saving && { opacity: 0.6 }]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={[modal.saveBtnText, { fontFamily: 'Inter_600SemiBold' }]}>Save</Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[modal.body, { paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Practitioner info */}
          <View style={[modal.practCard, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <Text style={[modal.practLabel, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              Practitioner
            </Text>
            <Text style={[modal.practName, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              {name}
            </Text>
          </View>

          {/* Date */}
          <View style={modal.fieldGroup}>
            <Text style={[modal.label, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
              Session Date
            </Text>
            <TextInput
              style={[modal.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground, fontFamily: 'Inter_400Regular' }]}
              value={date}
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
            />
          </View>

          {/* Duration */}
          <View style={modal.fieldGroup}>
            <Text style={[modal.label, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
              Duration
            </Text>
            <View style={modal.durationRow}>
              <View style={modal.durationField}>
                <TextInput
                  style={[modal.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground, fontFamily: 'Inter_400Regular' }]}
                  value={durationHours}
                  onChangeText={setDurationHours}
                  placeholder="0"
                  placeholderTextColor={colors.mutedForeground}
                  keyboardType="number-pad"
                  maxLength={2}
                />
                <Text style={[modal.durationUnit, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>hrs</Text>
              </View>
              <View style={modal.durationField}>
                <TextInput
                  style={[modal.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground, fontFamily: 'Inter_400Regular' }]}
                  value={durationMins}
                  onChangeText={setDurationMins}
                  placeholder="0"
                  placeholderTextColor={colors.mutedForeground}
                  keyboardType="number-pad"
                  maxLength={2}
                />
                <Text style={[modal.durationUnit, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>min</Text>
              </View>
            </View>
          </View>

          {/* Type selector */}
          <View style={modal.fieldGroup}>
            <Text style={[modal.label, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
              Supervision Type
            </Text>
            <View style={modal.typeRow}>
              {SUPERVISION_TYPES.map(t => {
                const active = supType === t.value;
                return (
                  <Pressable
                    key={t.value}
                    style={[
                      modal.typeChip,
                      { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary + '15' : colors.card },
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setSupType(t.value);
                    }}
                  >
                    <Text style={[modal.typeChipText, { color: active ? colors.primary : colors.mutedForeground, fontFamily: active ? 'Inter_600SemiBold' : 'Inter_400Regular' }]}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Notes */}
          <View style={modal.fieldGroup}>
            <Text style={[modal.label, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>
              Notes <Text style={{ color: colors.mutedForeground, fontWeight: '400' }}>(optional)</Text>
            </Text>
            <TextInput
              style={[modal.textarea, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground, fontFamily: 'Inter_400Regular' }]}
              value={notes}
              onChangeText={setNotes}
              placeholder="Topics covered, observations…"
              placeholderTextColor={colors.mutedForeground}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
            />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const modal = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 8,
  },
  cancelBtn: { width: 70 },
  cancelText: { fontSize: 16 },
  title: { flex: 1, fontSize: 17, textAlign: 'center' },
  saveBtn: { width: 70, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, borderRadius: 20 },
  saveBtnText: { color: '#fff', fontSize: 15 },
  body: { padding: 20, gap: 20 },
  practCard: { padding: 14, borderRadius: 12, borderWidth: 1, gap: 2 },
  practLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  practName: { fontSize: 16 },
  fieldGroup: { gap: 6 },
  label: { fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15 },
  durationRow: { flexDirection: 'row', gap: 10 },
  durationField: { flex: 1, gap: 4 },
  durationUnit: { fontSize: 12, textAlign: 'center' },
  typeRow: { flexDirection: 'row', gap: 8 },
  typeChip: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10, borderWidth: 1 },
  typeChipText: { fontSize: 13 },
  textarea: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, minHeight: 90 },
});

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function SupervisionScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canLog = isPrivileged(user?.role ?? '');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const { start, end } = currentMonthRange();

  const { data, isLoading, isError, isRefetching, refetch } = useQuery({
    queryKey: qk.eidbiSummary(start, end),
    queryFn: () => api.eidbi.summary(start, end),
    enabled: canLog,
  });

  const [selected, setSelected] = useState<EidbiTherapistSummary | null>(null);
  const [modalVisible, setModalVisible] = useState(false);

  const { mutateAsync: logSession } = useMutation({
    mutationFn: (input: CreateSupervisionInput) => api.eidbi.logSupervision(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: qk.eidbiSummary(start, end) });
    },
  });

  const handleOpenLog = useCallback((item: EidbiTherapistSummary) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelected(item);
    setModalVisible(true);
  }, []);

  const summary = data?.summary ?? [];
  const compliantCount = summary.filter(s => s.compliant).length;

  if (!canLog) {
    return (
      <View style={[s.container, { backgroundColor: colors.background }]}>
        <View style={[s.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
          <Text style={[s.headerTitle, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
            Supervision
          </Text>
        </View>
        <View style={s.center}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="lock.fill" size={32} tintColor={colors.mutedForeground} />
          ) : (
            <Feather name="lock" size={32} color={colors.mutedForeground} />
          )}
          <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            BCBAs only
          </Text>
          <Text style={[s.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Only BCBAs and admins can view and log supervision sessions.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
        <View style={s.headerRow}>
          <Text style={[s.headerTitle, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
            Supervision
          </Text>
        </View>
        {!isLoading && !isError && (
          <Text style={[s.headerSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            {formatMonth()} · {compliantCount}/{summary.length} compliant
          </Text>
        )}
      </View>

      {isLoading ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : isError ? (
        <View style={s.center}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="exclamationmark.triangle" size={32} tintColor={colors.destructive} />
          ) : (
            <Feather name="alert-circle" size={32} color={colors.destructive} />
          )}
          <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            Couldn't load data
          </Text>
          <Pressable style={[s.retryBtn, { backgroundColor: colors.muted }]} onPress={() => refetch()}>
            <Text style={[s.retryBtnText, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>Retry</Text>
          </Pressable>
        </View>
      ) : summary.length === 0 ? (
        <View style={s.center}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="person.badge.clock" size={36} tintColor={colors.mutedForeground} />
          ) : (
            <Feather name="users" size={36} color={colors.mutedForeground} />
          )}
          <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            No practitioners
          </Text>
          <Text style={[s.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Add RBT staff on the web dashboard to track compliance here.
          </Text>
        </View>
      ) : (
        <FlatList
          data={summary}
          keyExtractor={item => item.therapist.id}
          renderItem={({ item }) => (
            <PractitionerCard item={item} onLog={handleOpenLog} colors={colors} />
          )}
          contentContainerStyle={[s.list, { paddingBottom: insets.bottom + 90 }]}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={refetch}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      )}

      <LogSessionModal
        practitioner={selected}
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        onSubmit={async (data) => { await logSession(data); }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 2,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerTitle: { fontSize: 28 },
  headerSub: { fontSize: 13 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  retryBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  retryBtnText: { fontSize: 15 },
  list: { paddingTop: 12, paddingHorizontal: 16, gap: 10 },
});
