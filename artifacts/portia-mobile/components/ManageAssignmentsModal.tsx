import React, { useEffect, useState, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { type TeamMember, api } from '@/lib/api';

type Props = {
  visible: boolean;
  learnerId: number;
  onClose: () => void;
  /** Called after any assignment change so the parent can re-fetch. */
  onChanged: () => void;
};

function memberDisplayName(m: TeamMember): string {
  const full = [m.firstName, m.lastName].filter(Boolean).join(' ');
  return full || m.email || m.id;
}

function Avatar({ member, colors }: { member: TeamMember; colors: ReturnType<typeof useColors> }) {
  const initials = [member.firstName, member.lastName]
    .filter(Boolean)
    .map(s => s![0].toUpperCase())
    .join('') || (member.email?.[0] ?? '?').toUpperCase();
  return (
    <View style={[am.avatar, { backgroundColor: colors.primary + '20' }]}>
      <Text style={[am.avatarText, { color: colors.primary, fontFamily: 'Inter_600SemiBold' }]}>
        {initials}
      </Text>
    </View>
  );
}

export function ManageAssignmentsModal({ visible, learnerId, onClose, onChanged }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const [assigned, setAssigned] = useState<TeamMember[]>([]);
  const [allMembers, setAllMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [assignedRes, teamRes] = await Promise.all([
        api.assignments.list(learnerId),
        api.team.list(),
      ]);
      setAssigned(assignedRes.therapists);
      setAllMembers(teamRes.members);
    } catch {
      // non-fatal — user sees empty state
    } finally {
      setLoading(false);
    }
  }, [learnerId]);

  useEffect(() => {
    if (visible) {
      load();
      setShowPicker(false);
    }
  }, [visible, load]);

  const assignedIds = new Set(assigned.map(m => m.id));
  const unassigned = allMembers.filter(
    m => m.status === 'active' && m.role === 'rbt' && !assignedIds.has(m.id),
  );

  async function handleRemove(member: TeamMember) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    Alert.alert(
      'Remove behavior technician',
      `Remove ${memberDisplayName(member)} from this learner? They will lose learner access.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setRemovingId(member.id);
            try {
              await api.assignments.remove(learnerId, member.id);
              setAssigned(prev => prev.filter(m => m.id !== member.id));
              onChanged();
            } catch (e: unknown) {
              const msg = e instanceof Error ? e.message : 'Failed to remove therapist';
              Alert.alert('Error', msg);
            } finally {
              setRemovingId(null);
            }
          },
        },
      ],
    );
  }

  async function handleAdd(member: TeamMember) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setAddingId(member.id);
    setShowPicker(false);
    try {
      await api.assignments.add(learnerId, member.id);
      setAssigned(prev => [...prev, member]);
      onChanged();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to add therapist';
      Alert.alert('Error', msg);
    } finally {
      setAddingId(null);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[am.sheet, { backgroundColor: colors.background }]}>
        {/* Handle bar */}
        <View style={[am.handleBar, { backgroundColor: colors.border }]} />

        {/* Header */}
        <View style={[am.header, { borderBottomColor: colors.border }]}>
          <View style={am.headerSpacer} />
          <Text style={[am.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
             Assigned BTs
          </Text>
          <Pressable style={am.headerSpacer} onPress={onClose} hitSlop={12}>
            <Text style={[am.doneText, { color: colors.primary, fontFamily: 'Inter_600SemiBold' }]}>
              Done
            </Text>
          </Pressable>
        </View>

        {loading ? (
          <View style={am.center}>
            <ActivityIndicator color={colors.primary} size="large" />
          </View>
        ) : (
          <ScrollView
            style={am.body}
            contentContainerStyle={[am.bodyContent, { paddingBottom: insets.bottom + 32 }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Current assignments */}
            <Text style={[am.sectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
              CURRENTLY ASSIGNED
            </Text>

            <View style={[am.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {assigned.length === 0 ? (
                <View style={am.emptyRow}>
                  <Text style={[am.emptyText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                     No behavior technicians assigned
                  </Text>
                </View>
              ) : (
                assigned.map((member, idx) => {
                  const isRemoving = removingId === member.id;
                  const isLast = idx === assigned.length - 1;
                  return (
                    <View
                      key={member.id}
                      style={[
                        am.memberRow,
                        !isLast && { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
                      ]}
                    >
                      <Avatar member={member} colors={colors} />
                      <View style={am.memberInfo}>
                        <Text style={[am.memberName, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]} numberOfLines={1}>
                          {memberDisplayName(member)}
                        </Text>
                        <Text style={[am.memberRole, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                          {member.role.toUpperCase()}
                        </Text>
                      </View>
                      <Pressable
                        style={[am.removeBtn, { backgroundColor: colors.destructive + '15' }]}
                        onPress={() => handleRemove(member)}
                        disabled={isRemoving}
                        hitSlop={8}
                      >
                        {isRemoving ? (
                          <ActivityIndicator size="small" color={colors.destructive} />
                        ) : Platform.OS === 'ios' ? (
                          <SymbolView name="minus.circle.fill" size={20} tintColor={colors.destructive} />
                        ) : (
                          <Feather name="user-minus" size={16} color={colors.destructive} />
                        )}
                      </Pressable>
                    </View>
                  );
                })
              )}
            </View>

            {/* Add therapist */}
            {unassigned.length > 0 && (
              <>
                <Text style={[am.sectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium', marginTop: 24 }]}>
                   ADD BEHAVIOR TECHNICIAN
                </Text>

                <Pressable
                  style={[am.addTrigger, { backgroundColor: colors.card, borderColor: colors.border }]}
                  onPress={() => setShowPicker(o => !o)}
                >
                  {Platform.OS === 'ios' ? (
                    <SymbolView name="person.badge.plus" size={18} tintColor={colors.primary} />
                  ) : (
                    <Feather name="user-plus" size={18} color={colors.primary} />
                  )}
                  <Text style={[am.addTriggerText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>
                    Select a therapist to add…
                  </Text>
                  <Feather
                    name={showPicker ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={colors.mutedForeground}
                  />
                </Pressable>

                {showPicker && (
                  <View style={[am.card, { backgroundColor: colors.card, borderColor: colors.border, marginTop: 6 }]}>
                    {unassigned.map((member, idx) => {
                      const isAdding = addingId === member.id;
                      const isLast = idx === unassigned.length - 1;
                      return (
                        <Pressable
                          key={member.id}
                          style={[
                            am.memberRow,
                            !isLast && { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
                          ]}
                          onPress={() => handleAdd(member)}
                          disabled={isAdding || !!addingId}
                        >
                          <Avatar member={member} colors={colors} />
                          <View style={am.memberInfo}>
                            <Text style={[am.memberName, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]} numberOfLines={1}>
                              {memberDisplayName(member)}
                            </Text>
                            <Text style={[am.memberRole, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                              {member.role.toUpperCase()}
                            </Text>
                          </View>
                          {isAdding ? (
                            <ActivityIndicator size="small" color={colors.primary} />
                          ) : (
                            Platform.OS === 'ios' ? (
                              <SymbolView name="plus.circle.fill" size={20} tintColor={colors.primary} />
                            ) : (
                              <Feather name="plus-circle" size={20} color={colors.primary} />
                            )
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </>
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const am = StyleSheet.create({
  sheet: { flex: 1 },
  handleBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerSpacer: { minWidth: 60 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17 },
  doneText: { fontSize: 16, textAlign: 'right' },
  body: { flex: 1 },
  bodyContent: { padding: 20, gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sectionLabel: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  emptyRow: {
    paddingHorizontal: 16,
    paddingVertical: 18,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 14 },
  memberInfo: { flex: 1 },
  memberName: { fontSize: 15 },
  memberRole: { fontSize: 11, marginTop: 1 },
  removeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  addTriggerText: { flex: 1, fontSize: 15 },
});
