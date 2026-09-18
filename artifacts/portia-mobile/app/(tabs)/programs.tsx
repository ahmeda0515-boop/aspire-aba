/**
 * Programs tab — shows programs that are close to mastery across the BCBA's caseload.
 * Only visible to BCBA / admin roles (the API enforces this too).
 */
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
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { api, type AllProgramItem } from '@/lib/api';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sessionWord(n: number) {
  return n === 1 ? '1 session' : `${n} sessions`;
}

// ─── Row ─────────────────────────────────────────────────────────────────────

function ProgramRow({
  item,
  onPress,
  colors,
}: {
  item: AllProgramItem;
  onPress: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  const pct = item.latestTrialPct;
  const pctColor =
    pct === null ? colors.mutedForeground :
    pct >= 80 ? '#10b981' :
    pct >= 60 ? '#f59e0b' :
    '#ef4444';

  const sessionsLeft = item.sessionsNeeded ?? 0;

  return (
    <Pressable
      style={({ pressed }) => [
        row.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        pressed && { opacity: 0.82, transform: [{ scale: 0.99 }] },
      ]}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
    >
      {/* Left: star icon */}
      <View style={[row.iconWrap, { backgroundColor: '#fef9c3' }]}>
        {Platform.OS === 'ios' ? (
          <SymbolView name="star.fill" size={18} tintColor="#ca8a04" />
        ) : (
          <Feather name="star" size={18} color="#ca8a04" />
        )}
      </View>

      {/* Center: text */}
      <View style={row.body}>
        <Text style={[row.programName, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={[row.learnerName, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
          {item.learnerName}
        </Text>
        {(item.masteryPct != null && item.masterySessions != null) ? (
          <Text style={[row.criteria, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            Mastery: {item.masteryPct}% × {item.masterySessions} sessions
            {sessionsLeft > 0 ? ` · ${sessionWord(sessionsLeft)} to go` : ''}
          </Text>
        ) : null}
      </View>

      {/* Right: latest % */}
      <View style={row.right}>
        {pct !== null ? (
          <Text style={[row.pct, { color: pctColor, fontFamily: 'Inter_700Bold' }]}>
            {pct}%
          </Text>
        ) : (
          <Text style={[row.pctNull, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            —
          </Text>
        )}
        <Text style={[row.pctLabel, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          latest
        </Text>
        {Platform.OS === 'ios' ? (
          <SymbolView name="chevron.right" size={14} tintColor={colors.mutedForeground} />
        ) : (
          <Feather name="chevron-right" size={14} color={colors.mutedForeground} />
        )}
      </View>
    </Pressable>
  );
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function ProgramsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();

  const [programs, setPrograms] = useState<AllProgramItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const { programs: all } = await api.programs.listAll();
      setPrograms(all.filter(p => p.isCloseToMastery));
    } catch (e) {
      setError((e as Error).message ?? 'Failed to load programs.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Reload every time the tab comes into focus so data stays fresh.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // BCBAs/admins only — therapists don't have access to the cross-learner endpoint.
  const privileged = isPrivileged(user?.role ?? '');

  return (
    <View style={[s.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
        <View style={s.headerRow}>
          <Text style={[s.title, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
            Close to Mastery
          </Text>
          {!loading && programs.length > 0 && (
            <View style={[s.badge, { backgroundColor: '#fef9c3' }]}>
              <Text style={[s.badgeText, { color: '#92400e', fontFamily: 'Inter_600SemiBold' }]}>
                {programs.length}
              </Text>
            </View>
          )}
        </View>
        <Text style={[s.subtitle, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          Programs 1–2 sessions from mastery
        </Text>
      </View>

      {/* Body */}
      {loading ? (
        <View style={s.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : !privileged ? (
        <View style={s.center}>
          <View style={[s.emptyIcon, { backgroundColor: colors.muted }]}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="lock.fill" size={26} tintColor={colors.mutedForeground} />
            ) : (
              <Feather name="lock" size={26} color={colors.mutedForeground} />
            )}
          </View>
          <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            BCBA access required
          </Text>
          <Text style={[s.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
            This view is available to BCBAs and administrators.
          </Text>
        </View>
      ) : error ? (
        <View style={s.center}>
          <Feather name="alert-circle" size={28} color="#ef4444" />
          <Text style={[s.errorText, { color: '#ef4444', fontFamily: 'Inter_400Regular' }]}>
            {error}
          </Text>
          <Pressable style={[s.retryBtn, { backgroundColor: colors.primary }]} onPress={() => load()}>
            <Text style={[s.retryText, { fontFamily: 'Inter_600SemiBold' }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={programs}
          keyExtractor={item => String(item.id)}
          renderItem={({ item }) => (
            <ProgramRow
              item={item}
              colors={colors}
              onPress={() =>
                router.push({
                  pathname: '/learner/[id]',
                  params: { id: String(item.learnerId), tab: 'programs' },
                })
              }
            />
          )}
          contentContainerStyle={[
            s.list,
            programs.length === 0 && s.listEmpty,
            { paddingBottom: bottomPad + 40 },
          ]}
          scrollEnabled={programs.length > 0}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load(true)}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          ListEmptyComponent={
            <View style={s.emptyWrap}>
              <View style={[s.emptyIcon, { backgroundColor: colors.muted }]}>
                {Platform.OS === 'ios' ? (
                  <SymbolView name="checkmark.seal.fill" size={26} tintColor={colors.mutedForeground} />
                ) : (
                  <Feather name="award" size={26} color={colors.mutedForeground} />
                )}
              </View>
              <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
                None close yet
              </Text>
              <Text style={[s.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                Programs within 2 sessions of mastery will appear here.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 2,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 28, letterSpacing: -0.5 },
  subtitle: { fontSize: 14 },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 20,
  },
  badgeText: { fontSize: 13 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 40,
  },
  errorText: { fontSize: 14, textAlign: 'center' },
  retryBtn: {
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 20,
    marginTop: 4,
  },
  retryText: { color: '#fff', fontSize: 15 },
  list: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  listEmpty: { flex: 1 },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 40,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 17 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
});

const row = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  body: { flex: 1, gap: 2 },
  programName: { fontSize: 15 },
  learnerName: { fontSize: 13 },
  criteria: { fontSize: 11, marginTop: 2 },
  right: { alignItems: 'center', gap: 2, flexShrink: 0 },
  pct: { fontSize: 20 },
  pctNull: { fontSize: 20 },
  pctLabel: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
});
