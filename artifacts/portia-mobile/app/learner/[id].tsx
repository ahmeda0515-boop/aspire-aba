import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { type LearnerInput, type TeamMember, api, qk } from '@/lib/api';
import { useOfflineSync } from '@/contexts/OfflineSyncContext';
import { type PendingNote, STUCK_THRESHOLD } from '@/lib/offlineQueue';
import { LearnerFormModal } from '@/components/LearnerFormModal';
import { ManageAssignmentsModal } from '@/components/ManageAssignmentsModal';
import { VBMAPPTab } from '@/components/VBMAPPTab';
import { ProgramsTab } from '@/components/ProgramsTab';
import { TreatmentPlanTab } from '@/components/TreatmentPlanTab';
import { LearnerUpcomingAppointments } from '@/components/LearnerUpcomingAppointments';
import {
  useGetLearner,
  useUpdateLearner,
  useListLearnerNotes,
  getGetLearnerQueryKey,
  getListLearnersQueryKey,
  type Learner,
  type LearnerNote,
  type LearnerList,
} from '@workspace/api-client-react';

type Tab = 'notes' | 'programs' | 'vbmapp' | 'plan';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function StatusBadge({ status, colors }: { status: string; colors: ReturnType<typeof useColors> }) {
  const lower = status.toLowerCase();
  const bg =
    lower === 'active' ? '#f0fdf4' :
    lower === 'mastered' ? colors.primary + '20' :
    lower === 'on hold' ? '#fff7ed' :
    colors.muted;
  const fg =
    lower === 'active' ? '#166534' :
    lower === 'mastered' ? colors.primary :
    lower === 'on hold' ? '#c2410c' :
    colors.mutedForeground;
  return (
    <View style={[ss.badge, { backgroundColor: bg }]}>
      <Text style={[ss.badgeText, { color: fg, fontFamily: 'Inter_500Medium' }]}>
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </Text>
    </View>
  );
}

function NoteCard({ note, colors }: { note: LearnerNote; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[ss.noteCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={ss.noteHeader}>
        <View style={[ss.datePill, { backgroundColor: colors.primary + '18' }]}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="calendar" size={12} tintColor={colors.primary} />
          ) : (
            <Feather name="calendar" size={12} color={colors.primary} />
          )}
          <Text style={[ss.datePillText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
            {formatDate(note.sessionDate)}
          </Text>
        </View>
        {note.status !== 'draft' && note.lateStatus === 'late' ? (
          <View style={[ss.lateBadge, { backgroundColor: '#fef2f2', borderColor: '#fca5a5' }]}>
            <Feather name="alert-circle" size={11} color="#dc2626" />
            <Text style={[ss.lateBadgeText, { color: '#b91c1c', fontFamily: 'Inter_600SemiBold' }]}>Late</Text>
          </View>
        ) : note.status !== 'draft' && note.lateStatus === 'unknown' ? (
          <View style={[ss.lateBadge, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <Text style={[ss.lateBadgeText, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Late unknown</Text>
          </View>
        ) : null}
        {note.status !== 'draft' && note.appointmentLinkage === 'unlinked' ? (
          <View style={[ss.lateBadge, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <Text style={[ss.lateBadgeText, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Unlinked</Text>
          </View>
        ) : null}
      </View>
      {note.content ? (
        <Text style={[ss.noteContent, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={4}>
          {note.content}
        </Text>
      ) : null}
      {note.targetsAddressed ? (
        <View style={ss.noteSection}>
          <Text style={[ss.noteSectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>TARGETS</Text>
          <Text style={[ss.noteSectionText, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>
            {note.targetsAddressed}
          </Text>
        </View>
      ) : null}
      {note.nextSteps ? (
        <View style={ss.noteSection}>
          <Text style={[ss.noteSectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>NEXT STEPS</Text>
          <Text style={[ss.noteSectionText, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>
            {note.nextSteps}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function PendingNoteCard({
  note,
  colors,
  isStuck,
  onRetry,
  onDelete,
}: {
  note: PendingNote;
  colors: ReturnType<typeof useColors>;
  isStuck: boolean;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const borderColor = isStuck ? '#ef4444' + '60' : colors.primary + '40';
  const [showDetail, setShowDetail] = useState(false);

  function handleLongPress() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      'Delete pending note?',
      "This note hasn't synced yet. Deleting it will remove it permanently.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: onDelete },
      ],
    );
  }

  return (
    <Pressable
      onLongPress={handleLongPress}
      delayLongPress={400}
      style={({ pressed }) => [{ opacity: pressed ? 0.75 : 1 }]}
    >
      <View style={[ss.noteCard, { backgroundColor: colors.card, borderColor, borderWidth: 1.5 }]}>
        <View style={[ss.noteHeader, { justifyContent: 'space-between' }]}>
          <View style={[ss.datePill, { backgroundColor: colors.primary + '18' }]}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="calendar" size={12} tintColor={colors.primary} />
            ) : (
              <Feather name="calendar" size={12} color={colors.primary} />
            )}
            <Text style={[ss.datePillText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
              {formatDate(note.data.sessionDate)}
            </Text>
          </View>
          {isStuck ? (
            <View style={[ss.pendingBadge, { backgroundColor: '#fef2f2', borderColor: '#fca5a5' }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="exclamationmark.triangle" size={11} tintColor="#ef4444" />
              ) : (
                <Feather name="alert-triangle" size={11} color="#ef4444" />
              )}
              <Text style={[ss.pendingBadgeText, { color: '#ef4444', fontFamily: 'Inter_600SemiBold' }]}>
                Sync failed
              </Text>
            </View>
          ) : (
            <View style={[ss.pendingBadge, { backgroundColor: '#fff7ed', borderColor: '#fed7aa' }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="clock.arrow.circlepath" size={11} tintColor="#c2410c" />
              ) : (
                <Feather name="clock" size={11} color="#c2410c" />
              )}
              <Text style={[ss.pendingBadgeText, { color: '#c2410c', fontFamily: 'Inter_500Medium' }]}>
                Pending sync
              </Text>
            </View>
          )}
        </View>
        {note.data.content ? (
          <Text style={[ss.noteContent, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={4}>
            {note.data.content}
          </Text>
        ) : null}
        {note.data.targetsAddressed ? (
          <View style={ss.noteSection}>
            <Text style={[ss.noteSectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>TARGETS</Text>
            <Text style={[ss.noteSectionText, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>
              {note.data.targetsAddressed}
            </Text>
          </View>
        ) : null}
        {note.data.nextSteps ? (
          <View style={ss.noteSection}>
            <Text style={[ss.noteSectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>NEXT STEPS</Text>
            <Text style={[ss.noteSectionText, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>
              {note.data.nextSteps}
            </Text>
          </View>
        ) : null}

        {/* Stuck-note error strip */}
        {isStuck && (
          <View style={[ss.stuckStrip, { backgroundColor: '#fef2f2', borderColor: '#fca5a5' }]}>
            <Pressable
              onPress={() => setShowDetail(v => !v)}
              style={ss.stuckStripMain}
            >
              <Text style={[ss.stuckStripText, { color: '#b91c1c', fontFamily: 'Inter_400Regular' }]}>
                This note couldn't be saved to the server after {note.failCount ?? 0} attempts.
                {showDetail && note.lastFailedAt
                  ? `\n\nLast tried: ${new Date(note.lastFailedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.\n\nThe note is stored safely on this device. Tap "Retry" to try again, or check your connection and the app will retry automatically.`
                  : ' Tap for details.'}
              </Text>
            </Pressable>
            <Pressable
              style={[ss.retryBtn, { backgroundColor: '#ef4444' }]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                onRetry();
              }}
            >
              <Feather name="refresh-cw" size={13} color="#ffffff" />
              <Text style={[ss.retryBtnText, { fontFamily: 'Inter_600SemiBold' }]}>Retry</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Pressable>
  );
}


export default function LearnerDetailScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const learnerId = parseInt(id ?? '0', 10);
  const { user } = useAuth();
  const canLog = true; // all roles can create notes for assigned learners
  const canEdit = isPrivileged(user?.role ?? '');

  const initialTab: Tab =
    tabParam === 'programs' ? 'programs' :
    tabParam === 'vbmapp' ? 'vbmapp' :
    tabParam === 'plan' ? 'plan' :
    'notes';
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);
  const [showEditForm, setShowEditForm] = useState(false);
  const [showManageAssignments, setShowManageAssignments] = useState(false);
  const { pendingCount, pendingNotes, stuckNotes, isSyncing, syncNow, retryNote, deletePendingNote } = useOfflineSync();

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const { data: learnerData, isLoading: learnerLoading } = useGetLearner(learnerId);
  const learner = learnerData?.learner;

  const { data: assignmentsData } = useQuery({
    queryKey: qk.assignments(learnerId),
    queryFn: () => api.assignments.list(learnerId),
    enabled: learnerId > 0,
  });
  const assignedTherapists: TeamMember[] = assignmentsData?.therapists ?? [];

  const { mutateAsync: updateLearner } = useUpdateLearner();

  async function handleUpdate(input: LearnerInput) {
    if (!learner) return;
    // Optimistic update both caches
    const optimistic: Learner = {
      ...learner,
      name: input.name,
      dateOfBirth: input.dateOfBirth ?? null,
      diagnosis: input.diagnosis ?? null,
      notes: input.notes ?? null,
    };
    queryClient.setQueryData(getGetLearnerQueryKey(learnerId), { learner: optimistic });
    queryClient.setQueryData<LearnerList>(getListLearnersQueryKey(), old => ({
      learners: (old?.learners ?? []).map(l => (l.id === learnerId ? optimistic : l)),
    }));
    try {
      const { learner: updated } = await updateLearner({
        id: learnerId,
        data: {
          name: input.name,
          dateOfBirth: input.dateOfBirth ?? null,
          diagnosis: input.diagnosis ?? null,
          notes: input.notes ?? null,
        },
      });
      queryClient.setQueryData(getGetLearnerQueryKey(learnerId), { learner: updated });
      queryClient.setQueryData<LearnerList>(getListLearnersQueryKey(), old => ({
        learners: (old?.learners ?? []).map(l => (l.id === learnerId ? updated : l)),
      }));
    } catch (e) {
      // Rollback
      queryClient.invalidateQueries({ queryKey: getGetLearnerQueryKey(learnerId) });
      queryClient.invalidateQueries({ queryKey: getListLearnersQueryKey() });
      throw e;
    }
  }

  const {
    data: notesData,
    isLoading: notesLoading,
    isRefetching: notesRefetching,
    refetch: refetchNotes,
  } = useListLearnerNotes(learnerId);
  const serverNotes = [...(notesData?.notes ?? [])].reverse() as LearnerNote[];

  // Filter offline queue to just this learner's pending notes
  const learnerPendingNotes = pendingNotes.filter(n => n.learnerId === learnerId);

  type NoteListItem =
    | { kind: 'pending'; note: PendingNote }
    | { kind: 'server'; note: LearnerNote };

  // Build a set of idempotency keys present in the server list.
  // The server echoes idempotencyKey back on every note it stores, but the
  // generated TS type doesn't declare it — cast to access the runtime value.
  const serverIdempotencyKeys = new Set<string>(
    serverNotes
      .map(n => (n as LearnerNote & { idempotencyKey?: string | null }).idempotencyKey)
      .filter((k): k is string => typeof k === 'string' && k.length > 0),
  );

  // Exclude any pending note whose idempotencyKey already appears in the server
  // list — this prevents a brief duplicate during the window between a
  // successful sync (which removes the pending entry from AsyncStorage) and the
  // server list refetch completing.
  const dedupedPendingNotes = learnerPendingNotes.filter(
    n => !serverIdempotencyKeys.has(n.idempotencyKey),
  );

  // Pending notes first (newest-queued first), then server notes (most recent first)
  const mergedNotes: NoteListItem[] = [
    ...[...dedupedPendingNotes].reverse().map(n => ({ kind: 'pending' as const, note: n })),
    ...serverNotes.map(n => ({ kind: 'server' as const, note: n })),
  ];

  const isTabLoading = activeTab === 'notes' ? notesLoading : false;
  const isTabRefetching = activeTab === 'notes' ? notesRefetching : false;
  const refetchTab = activeTab === 'notes' ? refetchNotes : async () => {};
  const tabCount = activeTab === 'notes' ? mergedNotes.length : 0;

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 8, borderBottomColor: colors.border }]}>
        <Pressable style={ss.backBtn} onPress={() => router.back()}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="chevron.left" size={20} tintColor={colors.primary} />
          ) : (
            <Feather name="arrow-left" size={22} color={colors.foreground} />
          )}
        </Pressable>
        <View style={ss.headerCenter}>
          {learnerLoading ? (
            <View style={[ss.nameSkeleton, { backgroundColor: colors.muted }]} />
          ) : (
            <Text style={[ss.headerName, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]} numberOfLines={1}>
              {learner?.name ?? 'Learner'}
            </Text>
          )}
          {learner?.diagnosis ? (
            <Text style={[ss.headerDiag, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
              {learner.diagnosis}
            </Text>
          ) : null}
        </View>
        {/* Edit button (privileged) or spacer */}
        {canEdit ? (
          <Pressable
            style={ss.backBtn}
            hitSlop={8}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setShowEditForm(true);
            }}
          >
            {Platform.OS === 'ios' ? (
              <SymbolView name="pencil" size={18} tintColor={colors.primary} />
            ) : (
              <Feather name="edit-2" size={18} color={colors.primary} />
            )}
          </Pressable>
        ) : (
          <View style={ss.backBtn} />
        )}
      </View>

      {/* Learner info strip — DOB + therapist assignment */}
      {learner && !learnerLoading ? (
        <View style={[ss.infoStrip, { backgroundColor: colors.muted, borderBottomColor: colors.border }]}>
          {learner.dateOfBirth ? (
            <View style={ss.infoStripRow}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="calendar.circle" size={14} tintColor={colors.mutedForeground} />
              ) : (
                <Feather name="calendar" size={14} color={colors.mutedForeground} />
              )}
              <Text style={[ss.infoStripText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                DOB: {formatDate(learner.dateOfBirth + 'T00:00:00')}
              </Text>
            </View>
          ) : null}

          {/* Therapist row with Manage button for BCBAs */}
          <View style={[ss.infoStripRow, ss.therapistRow]}>
            <View style={ss.therapistRowLeft}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="person.circle" size={14} tintColor={colors.mutedForeground} />
              ) : (
                <Feather name="user" size={14} color={colors.mutedForeground} />
              )}
              <Text style={[ss.infoStripText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                {assignedTherapists.length === 0
                  ? 'No therapist assigned'
                  : (assignedTherapists.length === 1 ? 'Therapist: ' : 'Therapists: ') +
                    assignedTherapists
                      .map(t => [t.firstName, t.lastName].filter(Boolean).join(' ') || t.email || 'Unknown')
                      .join(', ')}
              </Text>
            </View>
            {canEdit && (
              <Pressable
                style={[ss.manageBtn, { backgroundColor: colors.primary + '18' }]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setShowManageAssignments(true);
                }}
                hitSlop={8}
              >
                {Platform.OS === 'ios' ? (
                  <SymbolView name="person.badge.plus" size={12} tintColor={colors.primary} />
                ) : (
                  <Feather name="users" size={12} color={colors.primary} />
                )}
                <Text style={[ss.manageBtnText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
                  Manage
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      ) : null}

      {learner && !learnerLoading ? (
        <LearnerUpcomingAppointments learnerId={learnerId} />
      ) : null}

      {/* Segmented control */}
      <View style={[ss.seg, { backgroundColor: colors.muted, borderColor: colors.border }]}>
        {(['notes', 'programs', 'vbmapp', 'plan'] as const).map(tab => (
          <Pressable
            key={tab}
            style={[
              ss.segBtn,
              activeTab === tab && { backgroundColor: colors.card, shadowColor: '#000' },
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setActiveTab(tab);
            }}
          >
            <Text
              style={[
                ss.segText,
                {
                  color: activeTab === tab ? colors.foreground : colors.mutedForeground,
                  fontFamily: activeTab === tab ? 'Inter_600SemiBold' : 'Inter_400Regular',
                },
              ]}
            >
              {tab === 'notes' ? 'Notes' : tab === 'programs' ? 'Programs' : tab === 'vbmapp' ? 'VB-MAPP' : 'Plan'}
              {!isTabLoading && tabCount > 0 && activeTab === tab ? ` (${tabCount})` : ''}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Stuck-notes banner — shown when one or more notes for this learner have repeatedly failed */}
      {activeTab === 'notes' && stuckNotes.filter(n => n.learnerId === learnerId).length > 0 && (
        <View style={[ss.stuckBanner, { backgroundColor: '#fef2f2', borderColor: '#fca5a5' }]}>
          <View style={ss.stuckBannerLeft}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="exclamationmark.triangle.fill" size={15} tintColor="#ef4444" />
            ) : (
              <Feather name="alert-triangle" size={15} color="#ef4444" />
            )}
            <Text style={[ss.stuckBannerText, { color: '#b91c1c', fontFamily: 'Inter_500Medium' }]}>
              {stuckNotes.filter(n => n.learnerId === learnerId).length === 1
                ? "1 note couldn\u2019t be saved \u2014 scroll down to retry"
                : `${stuckNotes.filter(n => n.learnerId === learnerId).length} notes couldn\u2019t be saved \u2014 scroll down to retry`}
            </Text>
          </View>
        </View>
      )}

      {/* Offline pending banner — shown in Notes tab when there are queued notes */}
      {activeTab === 'notes' && pendingCount > 0 && (
        <Pressable
          onPress={() => syncNow()}
          style={[ss.offlineBanner, { backgroundColor: colors.primary + '12', borderColor: colors.primary + '30' }]}
        >
          <View style={ss.offlineBannerLeft}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="wifi.slash" size={14} tintColor={colors.primary} />
            ) : (
              <Feather name="wifi-off" size={14} color={colors.primary} />
            )}
            <Text style={[ss.offlineBannerText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
              {isSyncing
                ? 'Syncing offline notes…'
                : `${pendingCount} note${pendingCount === 1 ? '' : 's'} saved offline – will sync when connected`}
            </Text>
          </View>
          {!isSyncing && (
            <Feather name="refresh-cw" size={14} color={colors.primary} />
          )}
          {isSyncing && (
            <ActivityIndicator size="small" color={colors.primary} />
          )}
        </Pressable>
      )}

      {/* Tab content */}
      {activeTab === 'plan' ? (
        <TreatmentPlanTab learnerId={learnerId} />
      ) : activeTab === 'vbmapp' ? (
        <VBMAPPTab learnerId={learnerId} />
      ) : isTabLoading ? (
        <View style={ss.center}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : activeTab === 'notes' ? (
        <FlatList
          data={mergedNotes}
          keyExtractor={item =>
            item.kind === 'pending' ? `pending_${item.note.id}` : `server_${item.note.id}`
          }
          renderItem={({ item }) =>
            item.kind === 'pending'
              ? (
                <PendingNoteCard
                  note={item.note}
                  colors={colors}
                  isStuck={(item.note.failCount ?? 0) >= STUCK_THRESHOLD}
                  onRetry={() => retryNote(item.note.id)}
                  onDelete={() => deletePendingNote(item.note.id)}
                />
              )
              : <NoteCard note={item.note} colors={colors} />
          }
          contentContainerStyle={[
            ss.list,
            mergedNotes.length === 0 && ss.listEmpty,
            { paddingBottom: bottomPad + 100 },
          ]}
          scrollEnabled={mergedNotes.length > 0}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isTabRefetching}
              onRefresh={refetchTab}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          ListEmptyComponent={
            <View style={ss.empty}>
              <View style={[ss.emptyIcon, { backgroundColor: colors.muted }]}>
                {Platform.OS === 'ios' ? (
                  <SymbolView name="doc.text" size={26} tintColor={colors.mutedForeground} />
                ) : (
                  <Feather name="file-text" size={26} color={colors.mutedForeground} />
                )}
              </View>
              <Text style={[ss.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
                No session notes
              </Text>
              <Text style={[ss.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                Tap + to log the first note.
              </Text>
            </View>
          }
        />
      ) : (
        activeTab === 'programs' ? (
          <ProgramsTab learnerId={learnerId} />
        ) : null
      )}

      {/* FAB — Notes tab only */}
      {activeTab === 'notes' && canLog && (
        <Pressable
          style={({ pressed }) => [
            ss.fab,
            { backgroundColor: colors.primary, bottom: bottomPad + 28 },
            pressed && { opacity: 0.85, transform: [{ scale: 0.93 }] },
          ]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.push(`/new-note?learnerId=${learnerId}`);
          }}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="plus" size={24} tintColor="#ffffff" />
          ) : (
            <Feather name="plus" size={24} color="#ffffff" />
          )}
        </Pressable>
      )}

      {canEdit && (
        <LearnerFormModal
          visible={showEditForm}
          onClose={() => setShowEditForm(false)}
          onSubmit={handleUpdate}
          initialValues={learner}
        />
      )}

      {canEdit && (
        <ManageAssignmentsModal
          visible={showManageAssignments}
          learnerId={learnerId}
          onClose={() => setShowManageAssignments(false)}
          onChanged={() => queryClient.invalidateQueries({ queryKey: qk.assignments(learnerId) })}
        />
      )}
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', gap: 2 },
  headerName: { fontSize: 17 },
  headerDiag: { fontSize: 12 },
  nameSkeleton: { height: 18, width: 120, borderRadius: 8 },
  infoStrip: {
    flexDirection: 'column',
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  infoStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoStripText: { fontSize: 13, flexShrink: 1 },
  therapistRow: {
    justifyContent: 'space-between',
  },
  therapistRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    marginLeft: 8,
  },
  manageBtnText: { fontSize: 12 },
  seg: {
    flexDirection: 'row',
    margin: 16,
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 2,
  },
  segText: { fontSize: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: 16, paddingTop: 4, gap: 10 },
  listEmpty: { flex: 1 },
  noteCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 8 },
  noteHeader: { flexDirection: 'row', alignItems: 'center' },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  datePillText: { fontSize: 12 },
  lateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
  },
  lateBadgeText: { fontSize: 11 },
  noteContent: { fontSize: 14, lineHeight: 20 },
  noteSection: { gap: 2 },
  noteSectionLabel: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.7 },
  noteSectionText: { fontSize: 13, lineHeight: 18 },
  programCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  programHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  programName: { flex: 1, fontSize: 15 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  badgeText: { fontSize: 11 },
  programMeta: { fontSize: 12 },
  programDesc: { fontSize: 13, lineHeight: 18 },
  masteryRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, marginTop: 2, borderTopWidth: 1 },
  masteryLabel: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.7 },
  masteryText: { flex: 1, fontSize: 12 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 17 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  pendingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
    borderWidth: 1,
  },
  pendingBadgeText: { fontSize: 11 },
  stuckBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  stuckBannerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  stuckBannerText: { fontSize: 13, flex: 1 },
  stuckStrip: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
    marginTop: 2,
  },
  stuckStripMain: { flex: 1 },
  stuckStripText: { fontSize: 13, lineHeight: 18 },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryBtnText: { fontSize: 13, color: '#ffffff' },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  offlineBannerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  offlineBannerText: { fontSize: 13, flex: 1 },
  fab: {
    position: 'absolute',
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1c6ef2',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
});
