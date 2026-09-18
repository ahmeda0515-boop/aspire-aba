import React from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAuth, roleBadgeLabel, roleBadgeColor } from '@/contexts/AuthContext';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const displayName =
    user?.firstName && user?.lastName
      ? `${user.firstName} ${user.lastName}`
      : user?.firstName ?? user?.email ?? 'Therapist';

  const role = user?.role ?? 'bcba';
  const badge = roleBadgeColor(role);
  const initials = displayName
    .split(' ')
    .map(p => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  function confirmLogout() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: logout },
    ]);
  }

  return (
    <View style={[s.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}>
        <Text style={[s.headerTitle, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
          Profile
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={[
          s.content,
          { paddingBottom: bottomPad + (Platform.OS === 'web' ? 84 : 80) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Avatar + info */}
        <View style={[s.profileCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[s.avatar, { backgroundColor: colors.primary + '1A', borderColor: colors.primary + '40' }]}>
            {user?.profileImageUrl ? (
              <Text style={[s.avatarText, { color: colors.primary, fontFamily: 'Inter_700Bold' }]}>{initials}</Text>
            ) : (
              <Text style={[s.avatarText, { color: colors.primary, fontFamily: 'Inter_700Bold' }]}>{initials}</Text>
            )}
          </View>

          <View style={s.profileInfo}>
            <Text style={[s.profileName, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              {displayName}
            </Text>
            {user?.email ? (
              <Text style={[s.profileEmail, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                {user.email}
              </Text>
            ) : null}
            <View style={s.badgeRow}>
              <View style={[s.roleBadge, { backgroundColor: badge.bg }]}>
                <Text style={[s.roleBadgeText, { color: badge.text, fontFamily: 'Inter_600SemiBold' }]}>
                  {roleBadgeLabel(role)}
                </Text>
              </View>
              {role === 'rbt' && user?.btLevel ? (
                <View style={[s.roleBadge, { backgroundColor: '#e0e7ff' }]}>
                  <Text style={[s.roleBadgeText, { color: '#3730a3', fontFamily: 'Inter_600SemiBold' }]}>
                    Level {user.btLevel}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {/* RBT notice */}
        {role === 'rbt' && (
          <View style={[s.noticeCard, { backgroundColor: '#fef3c7', borderColor: '#fde68a' }]}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="lock.fill" size={16} tintColor="#b45309" />
            ) : (
              <Feather name="lock" size={16} color="#b45309" />
            )}
            <Text style={[s.noticeText, { fontFamily: 'Inter_400Regular' }]}>
              You have RBT access
              {user?.btLevel ? ` at Level ${user.btLevel}` : ''}
              {' '}— you can view and log notes for your assigned learners.
              {user?.btLevel === '1'
                ? ' As a Level 1 BT you may use 97155 (Observation & Direction) for Level 1 or Level 2 sessions.'
                : user?.btLevel === '2'
                ? ' As a Level 2 BT you may use 97155 (Observation & Direction) for Level 2 sessions only.'
                : ''}
              {' '}Contact your BCBA or admin to update your role or level.
            </Text>
          </View>
        )}

        {/* App info */}
        <View style={[s.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[s.row, { borderBottomColor: colors.border, borderBottomWidth: 1 }]}>
            <View style={[s.iconBox, { backgroundColor: colors.muted }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="app.badge" size={18} tintColor={colors.mutedForeground} />
              ) : (
                <Feather name="info" size={18} color={colors.mutedForeground} />
              )}
            </View>
            <Text style={[s.rowLabel, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]}>App</Text>
            <Text style={[s.rowValue, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>Aspire Pro</Text>
          </View>
          <View style={s.row}>
            <View style={[s.iconBox, { backgroundColor: colors.muted }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="number" size={18} tintColor={colors.mutedForeground} />
              ) : (
                <Feather name="tag" size={18} color={colors.mutedForeground} />
              )}
            </View>
            <Text style={[s.rowLabel, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]}>Version</Text>
            <Text style={[s.rowValue, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>1.0.0</Text>
          </View>
        </View>

        {/* Sign out */}
        <Pressable
          style={({ pressed }) => [
            s.signOutBtn,
            { backgroundColor: colors.destructive + '15', borderColor: colors.destructive + '30' },
            pressed && { opacity: 0.72 },
          ]}
          onPress={confirmLogout}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="arrow.right.square" size={18} tintColor={colors.destructive} />
          ) : (
            <Feather name="log-out" size={18} color={colors.destructive} />
          )}
          <Text style={[s.signOutText, { color: colors.destructive, fontFamily: 'Inter_600SemiBold' }]}>
            Sign out
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: 1 },
  headerTitle: { fontSize: 28 },
  content: { paddingHorizontal: 16, paddingTop: 20, gap: 12 },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    flexShrink: 0,
  },
  avatarText: { fontSize: 22 },
  profileInfo: { flex: 1, gap: 4 },
  profileName: { fontSize: 18 },
  profileEmail: { fontSize: 13 },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  roleBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  roleBadgeText: { fontSize: 12 },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 18, color: '#92400e' },
  section: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
  iconBox: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, fontSize: 15 },
  rowValue: { fontSize: 14 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  signOutText: { fontSize: 16 },
});
