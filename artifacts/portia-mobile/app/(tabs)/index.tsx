import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { type LearnerInput, api } from '@/lib/api';
import { LearnerFormModal } from '@/components/LearnerFormModal';
import {
  useListLearners,
  useCreateLearner,
  getListLearnersQueryKey,
  getGetLearnerQueryKey,
  type Learner,
  type LearnerList,
} from '@workspace/api-client-react';

function initials(name: string) {
  return name
    .split(' ')
    .map(p => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function LearnerCard({ learner, onPress }: { learner: Learner; onPress: () => void }) {
  const colors = useColors();

  return (
    <Pressable
      style={({ pressed }) => [
        s.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        pressed && { opacity: 0.82, transform: [{ scale: 0.99 }] },
      ]}
      onPress={onPress}
    >
      <View style={[s.avatar, { backgroundColor: colors.primary + '1A' }]}>
        <Text style={[s.avatarText, { color: colors.primary, fontFamily: 'Inter_700Bold' }]}>
          {initials(learner.name)}
        </Text>
      </View>

      <View style={s.cardInfo}>
        <Text style={[s.cardName, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
          {learner.name}
        </Text>
        {learner.diagnosis ? (
          <Text style={[s.cardSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
            {learner.diagnosis}
          </Text>
        ) : null}
        <Text style={[s.cardDate, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          Added {formatDate(learner.createdAt)}
        </Text>
      </View>

      {Platform.OS === 'ios' ? (
        <SymbolView name="chevron.right" size={16} tintColor={colors.mutedForeground} />
      ) : (
        <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
      )}
    </Pressable>
  );
}

function EmptyState({ isRbt, colors }: { isRbt: boolean; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={s.empty}>
      <View style={[s.emptyIcon, { backgroundColor: colors.muted }]}>
        {Platform.OS === 'ios' ? (
          <SymbolView name="person.2" size={28} tintColor={colors.mutedForeground} />
        ) : (
          <Feather name="users" size={28} color={colors.mutedForeground} />
        )}
      </View>
      <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
        No learners
      </Text>
      <Text style={[s.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
        {isRbt
          ? 'No learners are assigned to you yet.'
          : 'Learners you add from the web app will appear here.'}
      </Text>
    </View>
  );
}

export default function LearnersScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isRbt = user?.role === 'rbt';
  const canAdd = isPrivileged(user?.role ?? '');
  const [showForm, setShowForm] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const { data, isLoading, isRefetching, refetch, isError } = useListLearners();

  const learners = data?.learners ?? [];

  const { mutateAsync: createLearner } = useCreateLearner();

  const renderItem = useCallback(
    ({ item }: { item: Learner }) => (
      <LearnerCard learner={item} onPress={() => router.push(`/learner/${item.id}`)} />
    ),
    [router],
  );

  async function handleCreate(input: LearnerInput) {
    // Optimistic update
    const tempId = -Date.now();
    const optimistic: Learner = {
      id: tempId,
      therapistId: '',
      name: input.name,
      dateOfBirth: input.dateOfBirth ?? null,
      diagnosis: input.diagnosis ?? null,
      notes: input.notes ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    queryClient.setQueryData<LearnerList>(getListLearnersQueryKey(), old => ({
      learners: [...(old?.learners ?? []), optimistic],
    }));
    try {
      const { learner } = await createLearner({ data: { name: input.name, ...(input.dateOfBirth != null && { dateOfBirth: input.dateOfBirth }), ...(input.diagnosis != null && { diagnosis: input.diagnosis }), ...(input.notes != null && { notes: input.notes }) } });
      queryClient.setQueryData<LearnerList>(getListLearnersQueryKey(), old => ({
        learners: (old?.learners ?? []).map(l => (l.id === tempId ? learner : l)),
      }));
      // Seed the individual learner cache
      queryClient.setQueryData(getGetLearnerQueryKey(learner.id), { learner });

      // Assign therapist immediately if one was selected
      if (input.assignTherapistId) {
        await api.assignments.add(learner.id, input.assignTherapistId);
        // Invalidate the learner list so the assigned therapist's view updates
        queryClient.invalidateQueries({ queryKey: getListLearnersQueryKey() });
      }
    } catch (e) {
      // Rollback optimistic entry
      queryClient.setQueryData<LearnerList>(getListLearnersQueryKey(), old => ({
        learners: (old?.learners ?? []).filter(l => l.id !== tempId),
      }));
      throw e;
    }
  }

  return (
    <View style={[s.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
        <View style={s.headerRow}>
          <Text style={[s.headerTitle, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
            Learners
          </Text>
          {isRbt && (
            <View style={[s.rbtBadge, { backgroundColor: '#fef3c7' }]}>
              <Text style={[s.rbtBadgeText, { fontFamily: 'Inter_500Medium' }]}>RBT — Assigned only</Text>
            </View>
          )}
        </View>
        {!isLoading && !isError && (
          <Text style={[s.headerSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            {learners.length} {learners.length === 1 ? 'learner' : 'learners'}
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
          <Text style={[s.errorText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Couldn't load learners
          </Text>
          <Pressable style={[s.retryBtn, { backgroundColor: colors.muted }]} onPress={() => refetch()}>
            <Text style={[s.retryBtnText, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={learners}
          keyExtractor={item => String(item.id)}
          renderItem={renderItem}
          contentContainerStyle={[
            s.list,
            learners.length === 0 && s.listEmpty,
            { paddingBottom: insets.bottom + 90 },
          ]}
          scrollEnabled={learners.length > 0}
          ListEmptyComponent={<EmptyState isRbt={isRbt} colors={colors} />}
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

      {/* FAB — privileged users only */}
      {canAdd && (
        <Pressable
          style={({ pressed }) => [
            s.fab,
            { backgroundColor: colors.primary, bottom: insets.bottom + 28 },
            pressed && { opacity: 0.85, transform: [{ scale: 0.93 }] },
          ]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setShowForm(true);
          }}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="plus" size={24} tintColor="#ffffff" />
          ) : (
            <Feather name="plus" size={24} color="#ffffff" />
          )}
        </Pressable>
      )}

      <LearnerFormModal
        visible={showForm}
        onClose={() => setShowForm(false)}
        onSubmit={handleCreate}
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
  rbtBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
  },
  rbtBadgeText: { fontSize: 11, color: '#b45309' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorText: { fontSize: 15 },
  retryBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, marginTop: 4 },
  retryBtnText: { fontSize: 15 },
  list: { paddingTop: 12, paddingHorizontal: 16, gap: 10 },
  listEmpty: { flex: 1 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16 },
  cardInfo: { flex: 1, gap: 2 },
  cardName: { fontSize: 16 },
  cardSub: { fontSize: 13 },
  cardDate: { fontSize: 12, marginTop: 2 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 18 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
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
