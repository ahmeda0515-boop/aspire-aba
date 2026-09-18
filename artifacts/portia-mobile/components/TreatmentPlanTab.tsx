import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { api, type TreatmentPlan, type TreatmentPlanObjective } from '@/lib/api';

interface Props {
  learnerId: number;
}

// ── helpers ────────────────────────────────────────────────────────────────

function fmtDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  });
}

const OBJ_STATUSES = ['active', 'mastered', 'discontinued'] as const;

function statusLabel(s: string) {
  return s === 'mastered' ? 'Mastered' : s === 'discontinued' ? 'Discontinued' : 'Active';
}
function statusBg(s: string) {
  return s === 'mastered' ? '#f0fdf4' : s === 'discontinued' ? '#f1f5f9' : '#eef2ff';
}
function statusFg(s: string, primary: string, mutedFg: string) {
  return s === 'mastered' ? '#166534' : s === 'discontinued' ? mutedFg : primary;
}

// ── form state ─────────────────────────────────────────────────────────────

interface PlanFormState {
  effectiveDate: string;
  longTermGoals: string;
  behaviorTargets: string;
  teachingMethods: string;
  reinforcementStrategies: string;
  dataCollectionMethod: string;
  notes: string;
  objectives: Array<{ objective: string; targetBehavior: string; masteryNotes: string; status: string }>;
}

const emptyForm = (): PlanFormState => ({
  effectiveDate: new Date().toISOString().slice(0, 10),
  longTermGoals: '',
  behaviorTargets: '',
  teachingMethods: '',
  reinforcementStrategies: '',
  dataCollectionMethod: '',
  notes: '',
  objectives: [],
});

const planToForm = (p: TreatmentPlan): PlanFormState => ({
  effectiveDate: p.effectiveDate,
  longTermGoals: p.longTermGoals ?? '',
  behaviorTargets: p.behaviorTargets ?? '',
  teachingMethods: p.teachingMethods ?? '',
  reinforcementStrategies: p.reinforcementStrategies ?? '',
  dataCollectionMethod: p.dataCollectionMethod ?? '',
  notes: p.notes ?? '',
  objectives: (p.objectives ?? []).map(o => ({
    objective: o.objective,
    targetBehavior: o.targetBehavior ?? '',
    masteryNotes: o.masteryNotes ?? '',
    status: o.status,
  })),
});

// ── sub-components ─────────────────────────────────────────────────────────

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = true,
  colors,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={fs.field}>
      <Text style={[fs.fieldLabel, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>
        {label.toUpperCase()}
      </Text>
      <TextInput
        style={[
          fs.fieldInput,
          multiline && fs.fieldInputMulti,
          { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card, fontFamily: 'Inter_400Regular' },
        ]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'auto'}
      />
    </View>
  );
}

// ── main component ─────────────────────────────────────────────────────────

export function TreatmentPlanTab({ learnerId }: Props) {
  const colors = useColors();
  const { user } = useAuth();
  const canManage = isPrivileged(user?.role ?? '');

  const [plan, setPlan] = useState<TreatmentPlan | null>(null);
  const [archivedPlans, setArchivedPlans] = useState<TreatmentPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // Plan form modal
  const [formVisible, setFormVisible] = useState(false);
  const [editingPlan, setEditingPlan] = useState<TreatmentPlan | null>(null);
  const [form, setForm] = useState<PlanFormState>(emptyForm());
  const [saving, setSaving] = useState(false);

  // Inline add-objective
  const [addingObj, setAddingObj] = useState(false);
  const [newObj, setNewObj] = useState({ objective: '', targetBehavior: '', masteryNotes: '', status: 'active' });
  const [savingObj, setSavingObj] = useState(false);

  // Editing an objective inline
  const [editingObjId, setEditingObjId] = useState<number | null>(null);
  const [editObjForm, setEditObjForm] = useState({ objective: '', targetBehavior: '', masteryNotes: '', status: 'active' });

  // ── data loading ──────────────────────────────────────────────────────────

  const fetchPlans = useCallback(async () => {
    setError(null);
    try {
      const { plans } = await api.treatmentPlans.list(learnerId);
      const active = plans.find(p => p.status === 'active') ?? null;
      setArchivedPlans(plans.filter(p => p.status === 'archived'));
      if (active) {
        const { plan: full } = await api.treatmentPlans.get(learnerId, active.id);
        setPlan(full);
      } else {
        setPlan(null);
      }
    } catch {
      setError('Could not load treatment plan.');
    }
  }, [learnerId]);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true); else setLoading(true);
    await fetchPlans();
    if (refresh) setRefreshing(false); else setLoading(false);
  }, [fetchPlans]);

  useEffect(() => { load(); }, [load]);

  // ── plan CRUD ─────────────────────────────────────────────────────────────

  const openCreate = () => {
    setEditingPlan(null);
    setForm(emptyForm());
    setFormVisible(true);
  };

  const openEdit = async (p: TreatmentPlan) => {
    try {
      const { plan: full } = await api.treatmentPlans.get(learnerId, p.id);
      setEditingPlan(full);
      setForm(planToForm(full));
      setFormVisible(true);
    } catch {
      Alert.alert('Error', 'Could not load plan details.');
    }
  };

  const savePlan = async () => {
    if (!form.effectiveDate) return;
    setSaving(true);
    const payload = {
      effectiveDate: form.effectiveDate,
      longTermGoals: form.longTermGoals || null,
      behaviorTargets: form.behaviorTargets || null,
      teachingMethods: form.teachingMethods || null,
      reinforcementStrategies: form.reinforcementStrategies || null,
      dataCollectionMethod: form.dataCollectionMethod || null,
      notes: form.notes || null,
      objectives: form.objectives.filter(o => o.objective.trim()).map((o, i) => ({
        objective: o.objective,
        targetBehavior: o.targetBehavior || null,
        masteryNotes: o.masteryNotes || null,
        status: o.status,
        sortOrder: i,
      })),
    };
    try {
      if (editingPlan) {
        await api.treatmentPlans.update(learnerId, editingPlan.id, payload);
      } else {
        await api.treatmentPlans.create(learnerId, { ...payload, status: 'active' });
      }
      setFormVisible(false);
      await load();
    } catch {
      Alert.alert('Error', 'Could not save treatment plan. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDeletePlan = (planId: number) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      'Delete treatment plan?',
      'This action cannot be undone. All objectives in this plan will also be deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive',
          onPress: async () => {
            try {
              await api.treatmentPlans.delete(learnerId, planId);
              await load();
            } catch {
              Alert.alert('Error', 'Could not delete plan.');
            }
          },
        },
      ],
    );
  };

  // ── objective CRUD ────────────────────────────────────────────────────────

  const addObjective = async () => {
    if (!plan || !newObj.objective.trim()) return;
    setSavingObj(true);
    try {
      const { objective } = await api.treatmentPlans.objectives.add(learnerId, plan.id, {
        objective: newObj.objective,
        targetBehavior: newObj.targetBehavior || null,
        masteryNotes: newObj.masteryNotes || null,
        status: newObj.status,
        sortOrder: plan.objectives?.length ?? 0,
      });
      setPlan(prev => prev ? { ...prev, objectives: [...(prev.objectives ?? []), objective] } : prev);
      setNewObj({ objective: '', targetBehavior: '', masteryNotes: '', status: 'active' });
      setAddingObj(false);
    } catch {
      Alert.alert('Error', 'Could not add objective.');
    } finally {
      setSavingObj(false);
    }
  };

  const startEditObj = (obj: TreatmentPlanObjective) => {
    setEditingObjId(obj.id);
    setEditObjForm({ objective: obj.objective, targetBehavior: obj.targetBehavior ?? '', masteryNotes: obj.masteryNotes ?? '', status: obj.status });
  };

  const saveEditObj = async () => {
    if (!plan || editingObjId === null || !editObjForm.objective.trim()) return;
    try {
      const { objective: updated } = await api.treatmentPlans.objectives.update(learnerId, plan.id, editingObjId, {
        objective: editObjForm.objective,
        targetBehavior: editObjForm.targetBehavior || null,
        masteryNotes: editObjForm.masteryNotes || null,
        status: editObjForm.status,
      });
      setPlan(prev => prev ? { ...prev, objectives: (prev.objectives ?? []).map(o => o.id === updated.id ? updated : o) } : prev);
      setEditingObjId(null);
    } catch {
      Alert.alert('Error', 'Could not save objective.');
    }
  };

  const confirmDeleteObj = (objId: number) => {
    if (!plan) return;
    Alert.alert('Delete objective?', 'This action cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await api.treatmentPlans.objectives.delete(learnerId, plan.id, objId);
            setPlan(prev => prev ? { ...prev, objectives: (prev.objectives ?? []).filter(o => o.id !== objId) } : prev);
          } catch {
            Alert.alert('Error', 'Could not delete objective.');
          }
        },
      },
    ]);
  };

  // ── rendering ─────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={[ss.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={[ss.center, { backgroundColor: colors.background }]}>
        <Text style={[ss.emptySubtitle, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>{error}</Text>
        <Pressable style={[ss.btn, { backgroundColor: colors.primary, marginTop: 12 }]} onPress={() => load()}>
          <Text style={[ss.btnText, { fontFamily: 'Inter_600SemiBold' }]}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  const objectives = plan?.objectives ?? [];

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={ss.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.primary} colors={[colors.primary]} />
        }
      >
        {/* Empty state */}
        {!plan && (
          <View style={ss.empty}>
            <View style={[ss.emptyIcon, { backgroundColor: colors.muted }]}>
              {Platform.OS === 'ios'
                ? <SymbolView name="doc.text.below.ecg" size={28} tintColor={colors.mutedForeground} />
                : <Feather name="clipboard" size={28} color={colors.mutedForeground} />}
            </View>
            <Text style={[ss.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>No treatment plan yet</Text>
            <Text style={[ss.emptySubtitle, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              {canManage ? 'Create a plan to document goals, targets, and procedures.' : 'A BCBA will create one when ready.'}
            </Text>
            {canManage && (
              <Pressable style={[ss.btn, { backgroundColor: colors.primary, marginTop: 16 }]} onPress={openCreate}>
                <Feather name="plus" size={15} color="#fff" />
                <Text style={[ss.btnText, { fontFamily: 'Inter_600SemiBold' }]}>Create Treatment Plan</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Active plan */}
        {plan && (
          <>
            {/* Header row */}
            <View style={ss.planHeader}>
              <View style={ss.planHeaderLeft}>
                <View style={[ss.badge, { backgroundColor: '#f0fdf4' }]}>
                  <Text style={[ss.badgeText, { color: '#166534', fontFamily: 'Inter_600SemiBold' }]}>Active</Text>
                </View>
                <Text style={[ss.versionText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                  v{plan.version} · {fmtDate(plan.effectiveDate)}
                </Text>
              </View>
              {canManage && (
                <View style={ss.planHeaderActions}>
                  <Pressable hitSlop={8} onPress={openCreate} style={[ss.iconBtn, { backgroundColor: colors.primary + '15' }]}>
                    <Feather name="plus" size={15} color={colors.primary} />
                  </Pressable>
                  <Pressable hitSlop={8} onPress={() => openEdit(plan)} style={[ss.iconBtn, { backgroundColor: colors.muted }]}>
                    <Feather name="edit-2" size={14} color={colors.mutedForeground} />
                  </Pressable>
                  <Pressable hitSlop={8} onPress={() => confirmDeletePlan(plan.id)} style={[ss.iconBtn, { backgroundColor: '#fef2f2' }]}>
                    <Feather name="trash-2" size={14} color="#ef4444" />
                  </Pressable>
                </View>
              )}
            </View>

            {/* Plan fields */}
            {([
              { label: 'Long-Term Goals', value: plan.longTermGoals },
              { label: 'Behavior Targets', value: plan.behaviorTargets },
              { label: 'Teaching Methods', value: plan.teachingMethods },
              { label: 'Reinforcement Strategies', value: plan.reinforcementStrategies },
              { label: 'Data Collection Method', value: plan.dataCollectionMethod },
              { label: 'Notes', value: plan.notes },
            ] as const).filter(f => f.value).map(f => (
              <View key={f.label} style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={[ss.sectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>
                  {f.label.toUpperCase()}
                </Text>
                <Text style={[ss.sectionValue, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]}>{f.value}</Text>
              </View>
            ))}

            {/* Objectives */}
            <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={ss.objHeader}>
                <Text style={[ss.sectionLabel, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>
                  SHORT-TERM OBJECTIVES ({objectives.length})
                </Text>
                {canManage && !addingObj && (
                  <Pressable onPress={() => setAddingObj(true)} hitSlop={8}>
                    <Feather name="plus" size={15} color={colors.primary} />
                  </Pressable>
                )}
              </View>

              {objectives.length === 0 && !addingObj && (
                <Text style={[ss.sectionValue, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular', fontStyle: 'italic' }]}>
                  No objectives recorded.
                </Text>
              )}

              {objectives.map((obj, i) => (
                <View key={obj.id} style={[ss.objRow, i < objectives.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
                  {editingObjId === obj.id && canManage ? (
                    /* Inline edit form */
                    <View style={{ flex: 1, gap: 6 }}>
                      <TextInput
                        style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                        value={editObjForm.objective}
                        onChangeText={v => setEditObjForm(f => ({ ...f, objective: v }))}
                        placeholder="Objective *"
                        placeholderTextColor={colors.mutedForeground}
                        multiline
                      />
                      <TextInput
                        style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                        value={editObjForm.targetBehavior}
                        onChangeText={v => setEditObjForm(f => ({ ...f, targetBehavior: v }))}
                        placeholder="Target behavior"
                        placeholderTextColor={colors.mutedForeground}
                      />
                      <TextInput
                        style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                        value={editObjForm.masteryNotes}
                        onChangeText={v => setEditObjForm(f => ({ ...f, masteryNotes: v }))}
                        placeholder="Mastery criteria"
                        placeholderTextColor={colors.mutedForeground}
                      />
                      <View style={ss.objStatusRow}>
                        {OBJ_STATUSES.map(s => (
                          <Pressable
                            key={s}
                            onPress={() => setEditObjForm(f => ({ ...f, status: s }))}
                            style={[ss.statusPill, { backgroundColor: editObjForm.status === s ? statusBg(s) : colors.muted }]}
                          >
                            <Text style={[ss.statusPillText, { color: editObjForm.status === s ? statusFg(s, colors.primary, colors.mutedForeground) : colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                              {statusLabel(s)}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                      <View style={ss.objEditActions}>
                        <Pressable onPress={() => setEditingObjId(null)} style={[ss.smBtn, { backgroundColor: colors.muted }]}>
                          <Text style={[ss.smBtnText, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>Cancel</Text>
                        </Pressable>
                        <Pressable onPress={saveEditObj} style={[ss.smBtn, { backgroundColor: colors.primary }]}>
                          <Text style={[ss.smBtnText, { color: '#fff', fontFamily: 'Inter_600SemiBold' }]}>Save</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    /* Read view */
                    <>
                      <View style={[ss.objDot, { backgroundColor: statusBg(obj.status) }]}>
                        <Text style={[ss.objDotText, { color: statusFg(obj.status, colors.primary, colors.mutedForeground), fontFamily: 'Inter_700Bold' }]}>
                          {obj.status === 'mastered' ? '✓' : obj.status === 'discontinued' ? '✕' : '○'}
                        </Text>
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[ss.objText, { color: obj.status === 'discontinued' ? colors.mutedForeground : colors.foreground, fontFamily: 'Inter_500Medium' }, obj.status === 'discontinued' && { textDecorationLine: 'line-through' }]}>
                          {obj.objective}
                        </Text>
                        {obj.targetBehavior ? <Text style={[ss.objMeta, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>Target: {obj.targetBehavior}</Text> : null}
                        {obj.masteryNotes ? <Text style={[ss.objMeta, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>Mastery: {obj.masteryNotes}</Text> : null}
                        <View style={[ss.statusPill, { backgroundColor: statusBg(obj.status), alignSelf: 'flex-start', marginTop: 2 }]}>
                          <Text style={[ss.statusPillText, { color: statusFg(obj.status, colors.primary, colors.mutedForeground), fontFamily: 'Inter_500Medium' }]}>
                            {statusLabel(obj.status)}
                          </Text>
                        </View>
                      </View>
                      {canManage && (
                        <View style={ss.objActions}>
                          <Pressable hitSlop={8} onPress={() => startEditObj(obj)}>
                            <Feather name="edit-2" size={13} color={colors.mutedForeground} />
                          </Pressable>
                          <Pressable hitSlop={8} onPress={() => confirmDeleteObj(obj.id)}>
                            <Feather name="trash-2" size={13} color="#ef4444" />
                          </Pressable>
                        </View>
                      )}
                    </>
                  )}
                </View>
              ))}

              {/* Add objective form */}
              {addingObj && (
                <View style={[ss.addObjForm, { borderTopColor: colors.border }]}>
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                    value={newObj.objective}
                    onChangeText={v => setNewObj(f => ({ ...f, objective: v }))}
                    placeholder="Objective *"
                    placeholderTextColor={colors.mutedForeground}
                    autoFocus
                    multiline
                  />
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                    value={newObj.targetBehavior}
                    onChangeText={v => setNewObj(f => ({ ...f, targetBehavior: v }))}
                    placeholder="Target behavior (optional)"
                    placeholderTextColor={colors.mutedForeground}
                  />
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontFamily: 'Inter_400Regular' }]}
                    value={newObj.masteryNotes}
                    onChangeText={v => setNewObj(f => ({ ...f, masteryNotes: v }))}
                    placeholder="Mastery criteria (optional)"
                    placeholderTextColor={colors.mutedForeground}
                  />
                  <View style={ss.objEditActions}>
                    <Pressable onPress={() => { setAddingObj(false); setNewObj({ objective: '', targetBehavior: '', masteryNotes: '', status: 'active' }); }} style={[ss.smBtn, { backgroundColor: colors.muted }]}>
                      <Text style={[ss.smBtnText, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]}>Cancel</Text>
                    </Pressable>
                    <Pressable onPress={addObjective} disabled={savingObj || !newObj.objective.trim()} style={[ss.smBtn, { backgroundColor: colors.primary, opacity: savingObj || !newObj.objective.trim() ? 0.5 : 1 }]}>
                      <Text style={[ss.smBtnText, { color: '#fff', fontFamily: 'Inter_600SemiBold' }]}>{savingObj ? 'Saving…' : 'Add'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>

            {/* Archived versions */}
            {archivedPlans.length > 0 && (
              <Pressable onPress={() => setShowHistory(v => !v)} style={[ss.historyToggle, { borderColor: colors.border }]}>
                {Platform.OS === 'ios'
                  ? <SymbolView name={showHistory ? 'chevron.up' : 'chevron.down'} size={14} tintColor={colors.mutedForeground} />
                  : <Feather name={showHistory ? 'chevron-up' : 'chevron-down'} size={14} color={colors.mutedForeground} />}
                <Text style={[ss.historyToggleText, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                  {archivedPlans.length} previous version{archivedPlans.length !== 1 ? 's' : ''}
                </Text>
              </Pressable>
            )}

            {showHistory && archivedPlans.map(p => (
              <View key={p.id} style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={ss.historyRow}>
                  <View style={[ss.badge, { backgroundColor: colors.muted }]}>
                    <Text style={[ss.badgeText, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Archived</Text>
                  </View>
                  <Text style={[ss.versionText, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular', flex: 1 }]}>
                    v{p.version} · {fmtDate(p.effectiveDate)}
                  </Text>
                  {canManage && (
                    <Pressable hitSlop={8} onPress={() => confirmDeletePlan(p.id)}>
                      <Feather name="trash-2" size={14} color="#ef4444" />
                    </Pressable>
                  )}
                </View>
              </View>
            ))}
          </>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Plan create/edit modal */}
      <Modal visible={formVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => !saving && setFormVisible(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: colors.background }}>
          {/* Modal header */}
          <View style={[fs.header, { borderBottomColor: colors.border, backgroundColor: colors.card }]}>
            <Pressable onPress={() => !saving && setFormVisible(false)} hitSlop={8}>
              <Text style={[fs.headerCancel, { color: colors.primary, fontFamily: 'Inter_400Regular' }]}>Cancel</Text>
            </Pressable>
            <Text style={[fs.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              {editingPlan ? `Edit Plan (v${editingPlan.version})` : 'New Treatment Plan'}
            </Text>
            <Pressable onPress={savePlan} disabled={saving || !form.effectiveDate} hitSlop={8}>
              <Text style={[fs.headerSave, { color: saving || !form.effectiveDate ? colors.mutedForeground : colors.primary, fontFamily: 'Inter_600SemiBold' }]}>
                {saving ? 'Saving…' : 'Save'}
              </Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={fs.scroll} keyboardShouldPersistTaps="handled">
            <Field label="Effective Date *" value={form.effectiveDate} onChangeText={v => setForm(f => ({ ...f, effectiveDate: v }))} placeholder="YYYY-MM-DD" multiline={false} colors={colors} />
            <Field label="Long-Term Goals" value={form.longTermGoals} onChangeText={v => setForm(f => ({ ...f, longTermGoals: v }))} placeholder="Describe long-term goals…" colors={colors} />
            <Field label="Behavior Targets" value={form.behaviorTargets} onChangeText={v => setForm(f => ({ ...f, behaviorTargets: v }))} placeholder="Target behaviors to reduce or increase…" colors={colors} />
            <Field label="Teaching Methods" value={form.teachingMethods} onChangeText={v => setForm(f => ({ ...f, teachingMethods: v }))} placeholder="DTT, NET, PECS, etc." colors={colors} />
            <Field label="Reinforcement Strategies" value={form.reinforcementStrategies} onChangeText={v => setForm(f => ({ ...f, reinforcementStrategies: v }))} placeholder="Preferred reinforcers and schedules…" colors={colors} />
            <Field label="Data Collection Method" value={form.dataCollectionMethod} onChangeText={v => setForm(f => ({ ...f, dataCollectionMethod: v }))} placeholder="Frequency, duration, percent correct…" colors={colors} />
            <Field label="Additional Notes" value={form.notes} onChangeText={v => setForm(f => ({ ...f, notes: v }))} placeholder="Any additional clinical notes…" colors={colors} />

            {/* Objectives in form */}
            <View style={fs.field}>
              <View style={ss.objHeader}>
                <Text style={[fs.fieldLabel, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>SHORT-TERM OBJECTIVES</Text>
                <Pressable onPress={() => setForm(f => ({ ...f, objectives: [...f.objectives, { objective: '', targetBehavior: '', masteryNotes: '', status: 'active' }] }))} hitSlop={8}>
                  <Feather name="plus" size={15} color={colors.primary} />
                </Pressable>
              </View>
              {form.objectives.length === 0 && (
                <Text style={[ss.emptySubtitle, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 12 }]}>No objectives yet — tap + to add.</Text>
              )}
              {form.objectives.map((o, i) => (
                <View key={i} style={[fs.objBlock, { borderColor: colors.border, backgroundColor: colors.background }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <Text style={[fs.fieldLabel, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>OBJECTIVE {i + 1}</Text>
                    <Pressable hitSlop={8} onPress={() => setForm(f => ({ ...f, objectives: f.objectives.filter((_, idx) => idx !== i) }))}>
                      <Feather name="trash-2" size={13} color="#ef4444" />
                    </Pressable>
                  </View>
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card, fontFamily: 'Inter_400Regular', marginBottom: 4 }]}
                    value={o.objective}
                    onChangeText={v => setForm(f => ({ ...f, objectives: f.objectives.map((obj, idx) => idx === i ? { ...obj, objective: v } : obj) }))}
                    placeholder="Objective description *"
                    placeholderTextColor={colors.mutedForeground}
                    multiline
                  />
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card, fontFamily: 'Inter_400Regular', marginBottom: 4 }]}
                    value={o.targetBehavior}
                    onChangeText={v => setForm(f => ({ ...f, objectives: f.objectives.map((obj, idx) => idx === i ? { ...obj, targetBehavior: v } : obj) }))}
                    placeholder="Target behavior (optional)"
                    placeholderTextColor={colors.mutedForeground}
                  />
                  <TextInput
                    style={[ss.objInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card, fontFamily: 'Inter_400Regular', marginBottom: 6 }]}
                    value={o.masteryNotes}
                    onChangeText={v => setForm(f => ({ ...f, objectives: f.objectives.map((obj, idx) => idx === i ? { ...obj, masteryNotes: v } : obj) }))}
                    placeholder="Mastery criteria (optional)"
                    placeholderTextColor={colors.mutedForeground}
                  />
                  <View style={ss.objStatusRow}>
                    {OBJ_STATUSES.map(s => (
                      <Pressable
                        key={s}
                        onPress={() => setForm(f => ({ ...f, objectives: f.objectives.map((obj, idx) => idx === i ? { ...obj, status: s } : obj) }))}
                        style={[ss.statusPill, { backgroundColor: o.status === s ? statusBg(s) : colors.muted }]}
                      >
                        <Text style={[ss.statusPillText, { color: o.status === s ? statusFg(s, colors.primary, colors.mutedForeground) : colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                          {statusLabel(s)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </View>

            <View style={{ height: 40 }} />
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

// ── styles ─────────────────────────────────────────────────────────────────

const ss = StyleSheet.create({
  scroll: { padding: 12, gap: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { fontSize: 16, textAlign: 'center', marginBottom: 6 },
  emptySubtitle: { fontSize: 13, textAlign: 'center', lineHeight: 18 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12 },
  btnText: { color: '#fff', fontSize: 14 },
  planHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  planHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  planHeaderActions: { flexDirection: 'row', gap: 6 },
  iconBtn: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 20 },
  badgeText: { fontSize: 11 },
  versionText: { fontSize: 12 },
  section: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 6 },
  sectionLabel: { fontSize: 10, letterSpacing: 0.5, marginBottom: 2 },
  sectionValue: { fontSize: 14, lineHeight: 20 },
  objHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  objRow: { flexDirection: 'row', gap: 10, paddingVertical: 10, alignItems: 'flex-start' },
  objDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
  objDotText: { fontSize: 12 },
  objText: { fontSize: 14, lineHeight: 19 },
  objMeta: { fontSize: 12, lineHeight: 16 },
  objActions: { flexDirection: 'column', gap: 6, paddingLeft: 4 },
  objInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  objStatusRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  objEditActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', marginTop: 6 },
  addObjForm: { borderTopWidth: 1, paddingTop: 10, gap: 6, marginTop: 6 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12 },
  statusPillText: { fontSize: 11 },
  smBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
  smBtnText: { fontSize: 13 },
  historyToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, borderTopWidth: 1, marginTop: 4 },
  historyToggleText: { fontSize: 13 },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});

const fs = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1 },
  headerCancel: { fontSize: 15 },
  headerTitle: { fontSize: 15, flex: 1, textAlign: 'center' },
  headerSave: { fontSize: 15 },
  scroll: { padding: 16, gap: 4 },
  field: { marginBottom: 14 },
  fieldLabel: { fontSize: 10, letterSpacing: 0.5, marginBottom: 5 },
  fieldInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14 },
  fieldInputMulti: { minHeight: 80 },
  objBlock: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 8 },
});
