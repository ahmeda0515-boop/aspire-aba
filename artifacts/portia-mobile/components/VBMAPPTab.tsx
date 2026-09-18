/**
 * VBMAPPTab — shows assessment history, domain scores, and trend view.
 * Designed for the learner detail screen (mobile).
 */
import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Polyline, Line, Circle, Text as SvgText } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { api, type VbmappAssessment, type CreateVbmappInput } from '@/lib/api';

// ─── Domain constants ──────────────────────────────────────────────────────

const VBMAPP_DOMAINS = [
  { id: 'mand', label: 'Mand' },
  { id: 'tact', label: 'Tact' },
  { id: 'echoics', label: 'Echoics' },
  { id: 'listener', label: 'Listener Responding' },
  { id: 'vp_mts', label: 'VP/MTS' },
  { id: 'independent_play', label: 'Independent Play' },
  { id: 'social', label: 'Social Behavior' },
  { id: 'motor_imitation', label: 'Motor Imitation' },
  { id: 'vocal_imitation', label: 'Vocal Imitation' },
  { id: 'linguistics', label: 'Linguistics' },
  { id: 'group', label: 'Group & Classroom' },
  { id: 'sequencing', label: 'Sequencing & Memory' },
  { id: 'math', label: 'Math' },
  { id: 'reading', label: 'Reading' },
  { id: 'writing', label: 'Writing' },
  { id: 'lrffc', label: 'LRFFC' },
] as const;

const L_COLORS = { L1: '#3b82f6', L2: '#8b5cf6', L3: '#10b981' };
const MAX_LEVEL = 5;
const MAX_DOMAIN = MAX_LEVEL * 3; // 15

type ScoreMap = Record<string, { level1: number; level2: number; level3: number }>;
function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function totalScore(a: VbmappAssessment) {
  return (a.scores ?? []).reduce((s, d) => s + d.level1 + d.level2 + d.level3, 0);
}

/** Returns true only when the assessment has at least one domain score row */
function hasScores(a: VbmappAssessment) {
  return Array.isArray(a.scores) && a.scores.length > 0;
}

// ─── Sub-components ───────────────────────────────────────────────────────

function SegControl({
  value, onChange, colors,
}: {
  value: 'single' | 'trend';
  onChange: (v: 'single' | 'trend') => void;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[seg.wrap, { backgroundColor: colors.muted, borderColor: colors.border }]}>
      {(['single', 'trend'] as const).map((v) => (
        <Pressable
          key={v}
          onPress={() => { Haptics.selectionAsync(); onChange(v); }}
          style={[seg.btn, value === v && { backgroundColor: colors.card }]}
        >
          <Text style={[
            seg.txt,
            {
              color: value === v ? colors.foreground : colors.mutedForeground,
              fontFamily: value === v ? 'Inter_600SemiBold' : 'Inter_400Regular',
            },
          ]}>
            {v === 'single' ? 'Single' : 'Trend'}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const seg = StyleSheet.create({
  wrap: {
    flexDirection: 'row', borderRadius: 10, padding: 3, borderWidth: 1, alignSelf: 'flex-start',
  },
  btn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
  txt: { fontSize: 13 },
});

/** Horizontal stacked bar per domain */
function DomainBar({
  label, l1, l2, l3, delta, colors,
}: {
  label: string; l1: number; l2: number; l3: number;
  delta?: number | null;
  colors: ReturnType<typeof useColors>;
}) {
  const total = l1 + l2 + l3;
  const badgeColor = delta != null && delta > 0
    ? '#10b981'
    : delta != null && delta < 0
    ? '#ef4444'
    : null;
  return (
    <View style={db.row}>
      <Text style={[db.label, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
        {label}
      </Text>
      <View style={db.barWrap}>
        <View style={db.track}>
          {l1 > 0 && (
            <View style={[db.seg, { flex: l1, backgroundColor: L_COLORS.L1 }]} />
          )}
          {l2 > 0 && (
            <View style={[db.seg, { flex: l2, backgroundColor: L_COLORS.L2 }]} />
          )}
          {l3 > 0 && (
            <View style={[db.seg, { flex: l3, backgroundColor: L_COLORS.L3 }]} />
          )}
          {/* fill remainder */}
          {total < MAX_DOMAIN && (
            <View style={{ flex: MAX_DOMAIN - total }} />
          )}
        </View>
        <Text style={[db.val, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
          {total}
        </Text>
        {/* Delta badge — shown when a prior assessment exists and score changed */}
        {delta != null && delta !== 0 && badgeColor ? (
          <View style={[db.badge, { backgroundColor: badgeColor + '22' }]}>
            <Text style={[db.badgeTxt, { color: badgeColor, fontFamily: 'Inter_600SemiBold' }]}>
              {delta > 0 ? `+${delta}` : String(delta)}
            </Text>
          </View>
        ) : delta != null ? (
          /* Spacer keeps layout stable when no change */
          <View style={db.badgeSpacer} />
        ) : null}
      </View>
    </View>
  );
}

const db = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  label: { fontSize: 12, width: 110 },
  barWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  track: { flex: 1, height: 10, borderRadius: 5, flexDirection: 'row', overflow: 'hidden', backgroundColor: '#e5e7eb' },
  seg: { height: 10 },
  val: { fontSize: 12, width: 22, textAlign: 'right' },
  badge: { borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, minWidth: 30, alignItems: 'center' },
  badgeTxt: { fontSize: 11 },
  badgeSpacer: { width: 30 },
});

/** Assessment list card */
function AssessmentCard({
  assessment, prevScores, selected, onPress, onBack, onEdit, onDelete, canEdit, colors,
}: {
  assessment: VbmappAssessment;
  /** Scores from the immediately preceding assessment; omit on the oldest card. */
  prevScores?: VbmappAssessment['scores'];
  selected: boolean;
  onPress: () => void;
  onBack: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  canEdit?: boolean;
  colors: ReturnType<typeof useColors>;
}) {
  const score = totalScore(assessment);
  const prevTotal = prevScores != null
    ? prevScores.reduce((s, d) => s + d.level1 + d.level2 + d.level3, 0)
    : null;
  const totalDelta = prevTotal != null ? score - prevTotal : null;
  const deltaBadgeColor = totalDelta != null && totalDelta > 0
    ? '#10b981'
    : totalDelta != null && totalDelta < 0
    ? '#ef4444'
    : null;
  return (
    <Pressable
      onPress={() => { Haptics.selectionAsync(); onPress(); }}
      style={[
        ac.card,
        {
          backgroundColor: colors.card,
          borderColor: selected ? colors.primary : colors.border,
        },
        selected && { shadowColor: colors.primary, shadowOpacity: 0.15, shadowOffset: { width: 0, height: 2 }, shadowRadius: 6, elevation: 3 },
      ]}
    >
      <View style={ac.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[ac.date, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            {fmtDate(assessment.assessmentDate)}
          </Text>
          <View style={ac.scoreRow}>
            <Text style={[ac.score, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
              Total: <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>{score}</Text>
              <Text style={{ color: colors.mutedForeground }}>/240</Text>
            </Text>
            {totalDelta != null && totalDelta !== 0 && deltaBadgeColor ? (
              <View style={[ac.deltaBadge, { backgroundColor: deltaBadgeColor + '22' }]}>
                <Text style={[ac.deltaBadgeTxt, { color: deltaBadgeColor, fontFamily: 'Inter_600SemiBold' }]}>
                  {totalDelta > 0 ? `+${totalDelta}` : String(totalDelta)}
                </Text>
              </View>
            ) : null}
          </View>
          {assessment.notes ? (
            <Text style={[ac.notes, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
              {assessment.notes}
            </Text>
          ) : null}
        </View>
        <View style={[ac.chevron]}>
          <Feather
            name={selected ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={selected ? colors.primary : colors.mutedForeground}
          />
        </View>
      </View>

      {/* Expanded domain scores */}
      {selected && assessment.scores && (
        <View style={[ac.detail, { borderTopColor: colors.border }]}>
          {/* Legend */}
          <View style={ac.legend}>
            {(['L1', 'L2', 'L3'] as const).map((k) => (
              <View key={k} style={ac.legendItem}>
                <View style={[ac.legendDot, { backgroundColor: L_COLORS[k] }]} />
                <Text style={[ac.legendTxt, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                  Level {k[1]}
                </Text>
              </View>
            ))}
          </View>
          {VBMAPP_DOMAINS.map((d) => {
            const s = assessment.scores!.find((sc) => sc.domain === d.id);
            const ps = prevScores?.find((sc) => sc.domain === d.id);
            const total = (s?.level1 ?? 0) + (s?.level2 ?? 0) + (s?.level3 ?? 0);
            // prevTotal is null when there is no prior assessment at all (oldest card),
            // which suppresses the delta badge entirely.
            // When prevScores IS present but this domain has no entry, we treat it as 0
            // (the domain was newly added or genuinely scored 0 in the prior assessment).
            // Either way the badge is suppressed only when delta === 0, not when the
            // domain entry is absent — so a new domain correctly shows its full score as a gain.
            const prevTotal = prevScores != null
              ? (ps?.level1 ?? 0) + (ps?.level2 ?? 0) + (ps?.level3 ?? 0)
              : null;
            const delta = prevTotal != null ? total - prevTotal : null;
            return (
              <DomainBar
                key={d.id}
                label={d.label}
                l1={s?.level1 ?? 0}
                l2={s?.level2 ?? 0}
                l3={s?.level3 ?? 0}
                delta={delta}
                colors={colors}
              />
            );
          })}
          {/* Edit / Delete actions (BCBAs only) */}
          {canEdit && (
            <View style={ac.actions}>
              <Pressable
                onPress={() => { Haptics.selectionAsync(); onEdit?.(); }}
                style={[ac.actionBtn, { backgroundColor: colors.muted, borderColor: colors.border }]}
              >
                <Feather name="edit-2" size={13} color={colors.mutedForeground} />
                <Text style={[ac.actionTxt, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Edit</Text>
              </Pressable>
              <Pressable
                onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); onDelete?.(); }}
                style={[ac.actionBtn, { backgroundColor: '#fee2e222', borderColor: '#fca5a5' }]}
              >
                <Feather name="trash-2" size={13} color="#ef4444" />
                <Text style={[ac.actionTxt, { color: '#ef4444', fontFamily: 'Inter_500Medium' }]}>Delete</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
}

const ac = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  date: { fontSize: 14 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  score: { fontSize: 12 },
  deltaBadge: { borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, minWidth: 28, alignItems: 'center' },
  deltaBadgeTxt: { fontSize: 11 },
  notes: { fontSize: 12, marginTop: 2 },
  chevron: { paddingTop: 2 },
  detail: { borderTopWidth: 1, marginTop: 10, paddingTop: 10, gap: 2 },
  legend: { flexDirection: 'row', gap: 12, marginBottom: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendTxt: { fontSize: 11 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e5e7eb' },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  actionTxt: { fontSize: 13 },
});

/** Simple SVG line chart for trend view */
function TrendChart({
  data, colors,
}: {
  data: { label: string; total: number }[];
  colors: ReturnType<typeof useColors>;
}) {
  const W = 320;
  const H = 160;
  const PAD = { top: 16, right: 16, bottom: 32, left: 32 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  if (data.length < 2) return null;

  const maxVal = Math.max(...data.map((d) => d.total), 1);
  const minVal = 0;

  const pts = data.map((d, i) => ({
    x: PAD.left + (i / (data.length - 1)) * innerW,
    y: PAD.top + (1 - (d.total - minVal) / (maxVal - minVal)) * innerH,
    label: d.label,
    total: d.total,
  }));

  const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <View style={{ alignSelf: 'stretch', alignItems: 'center', marginTop: 8 }}>
      <Svg width={W} height={H}>
        {/* Grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = PAD.top + t * innerH;
          const val = Math.round(maxVal * (1 - t));
          return (
            <React.Fragment key={t}>
              <Line
                x1={PAD.left} y1={y}
                x2={PAD.left + innerW} y2={y}
                stroke={colors.border}
                strokeWidth="1"
              />
              <SvgText
                x={PAD.left - 4} y={y + 4}
                fontSize="9" fill={colors.mutedForeground}
                textAnchor="end"
              >
                {val}
              </SvgText>
            </React.Fragment>
          );
        })}
        {/* Line */}
        <Polyline
          points={polyline}
          fill="none"
          stroke={colors.primary}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Dots + labels */}
        {pts.map((p, i) => (
          <React.Fragment key={i}>
            <Circle cx={p.x} cy={p.y} r={4} fill={colors.primary} />
            <SvgText
              x={p.x} y={H - 4}
              fontSize="9" fill={colors.mutedForeground}
              textAnchor="middle"
            >
              {p.label}
            </SvgText>
          </React.Fragment>
        ))}
      </Svg>
    </View>
  );
}

/** Improvement summary row */
function ImprovementRow({
  label, delta, first, last, colors,
}: { label: string; delta: number; first: number; last: number; colors: ReturnType<typeof useColors> }) {
  const color = delta > 0 ? '#10b981' : delta < 0 ? '#ef4444' : colors.mutedForeground;
  const icon = delta > 0 ? 'trending-up' : delta < 0 ? 'trending-down' : 'minus';
  return (
    <View style={[ir.row, { borderBottomColor: colors.border }]}>
      <Text style={[ir.label, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[ir.val, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>{first}</Text>
      <Text style={[ir.val, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>{last}</Text>
      <View style={ir.deltaWrap}>
        <Feather name={icon} size={12} color={color} />
        <Text style={[ir.deltaVal, { color, fontFamily: 'Inter_600SemiBold' }]}>
          {delta > 0 ? `+${delta}` : String(delta)}
        </Text>
      </View>
    </View>
  );
}

const ir = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  label: { flex: 1, fontSize: 12 },
  val: { width: 28, textAlign: 'center', fontSize: 12 },
  deltaWrap: { width: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 },
  deltaVal: { fontSize: 12 },
});

interface ModalProps {
  visible: boolean;
  mode: 'create' | 'edit';
  colors: ReturnType<typeof useColors>;
  insets: { bottom: number };
  formDate: string;
  formNotes: string;
  scores: ScoreMap;
  saving: boolean;
  onChangeDate: (v: string) => void;
  onChangeNotes: (v: string) => void;
  onChangeScore: (domain: string, level: 'level1' | 'level2' | 'level3', val: number) => void;
  onClose: () => void;
  onSubmit: () => void;
}
interface Props {
  learnerId: number;
}

export function VBMAPPTab({ learnerId }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const canCreate = user ? isPrivileged(user.role) : false;

  const [loading, setLoading] = useState(true);
  const [assessments, setAssessments] = useState<VbmappAssessment[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailMap, setDetailMap] = useState<Record<number, VbmappAssessment>>({});
  const [viewMode, setViewMode] = useState<'single' | 'trend'>('single');
  const [loadingTrend, setLoadingTrend] = useState(false);
  const [trendDetails, setTrendDetails] = useState<VbmappAssessment[]>([]);

  // ── New / Edit assessment modal ──
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formDate, setFormDate] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [scores, setScores] = useState<ScoreMap>(emptyScores);
  const [saving, setSaving] = useState(false);

  // Load assessment list
  const load = useCallback(() => {
    setLoading(true);
    api.vbmapp.list(learnerId)
      .then((d) => {
        const sorted = [...d.assessments].sort((a, b) =>
          a.assessmentDate.localeCompare(b.assessmentDate)
        );
        setAssessments(sorted);
        if (sorted.length > 0) {
          setSelectedId(sorted[sorted.length - 1].id);
        }
      })
      .catch(() => setAssessments([]))
      .finally(() => setLoading(false));
  }, [learnerId]);

  useEffect(() => { load(); }, [load]);

  const openModal = useCallback(() => {
    setEditingId(null);
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormNotes('');
    setScores(emptyScores());
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((assessment: VbmappAssessment) => {
    setEditingId(assessment.id);
    setFormDate(assessment.assessmentDate);
    setFormNotes(assessment.notes ?? '');
    // Populate scores from loaded detail
    const map = emptyScores();
    (assessment.scores ?? []).forEach((s) => {
      map[s.domain] = { level1: s.level1, level2: s.level2, level3: s.level3 };
    });
    setScores(map);
    setModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    if (saving) return;
    setModalOpen(false);
  }, [saving]);

  const handleSubmit = useCallback(async () => {
    if (!formDate || saving) return;
    setSaving(true);
    try {
      const payload: CreateVbmappInput = {
        assessmentDate: formDate,
        notes: formNotes.trim() || undefined,
        scores,
      };
      if (editingId != null) {
        const updated = await api.vbmapp.update(learnerId, editingId, payload);
        // Refresh detailMap entry and list
        setDetailMap((prev) => ({ ...prev, [updated.assessment.id]: updated.assessment }));
        setTrendDetails([]);
        load();
      } else {
        await api.vbmapp.create(learnerId, payload);
        setDetailMap({});
        setTrendDetails([]);
        load();
      }
      setModalOpen(false);
    } catch (err) {
      console.error('Failed to save assessment', err);
    } finally {
      setSaving(false);
    }
  }, [formDate, formNotes, scores, learnerId, editingId, saving, load]);

  const handleDelete = useCallback((assessmentId: number) => {
    Alert.alert(
      'Delete Assessment',
      'This assessment and all its scores will be permanently deleted. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.vbmapp.delete(learnerId, assessmentId);
              if (selectedId === assessmentId) setSelectedId(null);
              setDetailMap((prev) => {
                const next = { ...prev };
                delete next[assessmentId];
                return next;
              });
              setTrendDetails([]);
              load();
            } catch (err) {
              console.error('Failed to delete assessment', err);
              Alert.alert('Error', 'Failed to delete the assessment. Please try again.');
            }
          },
        },
      ]
    );
  }, [learnerId, selectedId, load]);

  const updateScore = useCallback((
    domain: string,
    level: 'level1' | 'level2' | 'level3',
    val: number,
  ) => {
    setScores((prev) => ({
      ...prev,
      [domain]: { ...prev[domain], [level]: val },
    }));
  }, []);

  // Load detail when a card is expanded
  useEffect(() => {
    if (!selectedId || detailMap[selectedId]) return;
    setLoadingDetail(true);
    api.vbmapp.get(learnerId, selectedId)
      .then((d) => {
        setDetailMap((prev) => ({ ...prev, [d.assessment.id]: d.assessment }));
      })
      .catch(() => {})
      .finally(() => setLoadingDetail(false));
  }, [selectedId, learnerId, detailMap]);

  // Eagerly fetch all assessment details in the background so header deltas are
  // available for every card immediately, without waiting for cards to be opened.
  // Runs whenever the assessment list changes; skips IDs already in detailMap.
  useEffect(() => {
    if (assessments.length === 0) return;
    const missing = assessments.filter((a) => !detailMap[a.id]);
    if (missing.length === 0) return;
    Promise.all(
      missing.map((a) =>
        api.vbmapp.get(learnerId, a.id)
          .then((d) => d.assessment)
          .catch(() => null)
      )
    ).then((results) => {
      const loaded = results.filter((r): r is NonNullable<typeof r> => r !== null);
      if (loaded.length === 0) return;
      setDetailMap((prev) => {
        const next = { ...prev };
        loaded.forEach((a) => { next[a.id] = a; });
        return next;
      });
    });
  // detailMap intentionally omitted — we only want to re-run when assessments
  // changes (new list load), not on every incremental detailMap update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessments, learnerId]);

  // Load all details when switching to trend view
  useEffect(() => {
    if (viewMode !== 'trend' || assessments.length < 2) return;
    setLoadingTrend(true);
    Promise.all(assessments.map((a) => api.vbmapp.get(learnerId, a.id).then((d) => d.assessment)))
      .then((details) => {
        const sorted = details.sort((a, b) => a.assessmentDate.localeCompare(b.assessmentDate));
        setTrendDetails(sorted);
        // Cache into detailMap too
        setDetailMap((prev) => {
          const next = { ...prev };
          sorted.forEach((a) => { next[a.id] = a; });
          return next;
        });
      })
      .catch(() => setTrendDetails([]))
      .finally(() => setLoadingTrend(false));
  }, [viewMode, assessments, learnerId]);

  // Assessments in reverse order for display (most recent first)
  const displayList = useMemo(() => [...assessments].reverse(), [assessments]);

  // Trend: total score line chart data — exclude assessments with no score rows
  const trendLineData = useMemo(() =>
    trendDetails
      .filter(hasScores)
      .map((a) => ({
        label: new Date(a.assessmentDate + 'T00:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }),
        total: totalScore(a),
      })),
    [trendDetails]
  );

  // How many assessments were skipped from the chart
  const trendSkippedCount = useMemo(() =>
    trendDetails.filter((a) => !hasScores(a)).length,
    [trendDetails]
  );

  // Trend: domain improvement summary — use first and last *complete* assessments
  const improvementSummary = useMemo(() => {
    const complete = trendDetails.filter(hasScores);
    if (complete.length < 2) return [];
    const first = complete[0];
    const last = complete[complete.length - 1];
    return VBMAPP_DOMAINS.map((d) => {
      const fs = first.scores?.find((sc) => sc.domain === d.id);
      const ls = last.scores?.find((sc) => sc.domain === d.id);
      const firstTotal = (fs?.level1 ?? 0) + (fs?.level2 ?? 0) + (fs?.level3 ?? 0);
      const lastTotal = (ls?.level1 ?? 0) + (ls?.level2 ?? 0) + (ls?.level3 ?? 0);
      return { id: d.id, label: d.label, firstTotal, lastTotal, delta: lastTotal - firstTotal };
    }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }, [trendDetails]);

  if (loading) {
    return (
      <View style={[vt.center, { flex: 1 }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (assessments.length === 0) {
    return (
      <View style={[vt.empty, { flex: 1 }]}>
        <View style={[vt.emptyIcon, { backgroundColor: colors.muted }]}>
          {Platform.OS === 'ios' ? (
            <SymbolView name="chart.bar" size={26} tintColor={colors.mutedForeground} />
          ) : (
            <Feather name="bar-chart-2" size={26} color={colors.mutedForeground} />
          )}
        </View>
        <Text style={[vt.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
          No VB-MAPP assessments
        </Text>
        <Text style={[vt.emptyBody, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
          {canCreate
            ? 'Record the first assessment to start tracking progress.'
            : 'Assessments are recorded by your BCBA.'}
        </Text>
        {canCreate && (
          <Pressable
            onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); openModal(); }}
            style={[vt.emptyBtn, { backgroundColor: colors.primary }]}
          >
            <Feather name="plus" size={16} color="#fff" />
            <Text style={[vt.emptyBtnTxt, { fontFamily: 'Inter_600SemiBold' }]}>New Assessment</Text>
          </Pressable>
        )}
        {/* Modal must still be rendered even when list is empty */}
        <NewAssessmentModal
          visible={modalOpen}
          mode={editingId != null ? 'edit' : 'create'}
          colors={colors}
          insets={insets}
          formDate={formDate}
          formNotes={formNotes}
          scores={scores}
          saving={saving}
          onChangeDate={setFormDate}
          onChangeNotes={setFormNotes}
          onChangeScore={updateScore}
          onClose={closeModal}
          onSubmit={handleSubmit}
        />
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={vt.scroll}
      showsVerticalScrollIndicator={false}
    >
      {/* Header row: mode toggle + New Assessment button */}
      <View style={vt.headerRow}>
        {assessments.length >= 2 ? (
          <SegControl value={viewMode} onChange={setViewMode} colors={colors} />
        ) : (
          <View />
        )}
        {canCreate && (
          <Pressable
            onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); openModal(); }}
            style={[vt.addBtn, { backgroundColor: colors.primary }]}
          >
            <Feather name="plus" size={15} color="#fff" />
            <Text style={[vt.addBtnTxt, { fontFamily: 'Inter_600SemiBold' }]}>New</Text>
          </Pressable>
        )}
      </View>

      {/* Mode toggle — only shown when 2+ assessments, already in header above */}

      {/* ── Single view ── */}
      {viewMode === 'single' && (
        <View style={{ gap: 10 }}>
          {displayList.map((a, idx) => {
            const isSelected = selectedId === a.id;
            const detail = detailMap[a.id];
            // Show scores if we have them from either the list or loaded detail
            const displayAssessment: VbmappAssessment = detail ?? a;
            // displayList is newest-first; the chronologically preceding
            // assessment is the next element in displayList (one step older).
            const prevA = displayList[idx + 1];
            const prevDetail = prevA ? detailMap[prevA.id] : undefined;
            return (
              <AssessmentCard
                key={a.id}
                assessment={displayAssessment}
                prevScores={prevDetail?.scores}
                selected={isSelected}
                onPress={() => setSelectedId(isSelected ? null : a.id)}
                onBack={() => setSelectedId(null)}
                canEdit={canCreate}
                onEdit={() => {
                  const detail = detailMap[a.id];
                  if (detail) openEditModal(detail);
                }}
                onDelete={() => handleDelete(a.id)}
                colors={colors}
              />
            );
          })}
          {loadingDetail && (
            <View style={vt.loadingRow}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[vt.loadingTxt, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                Loading scores…
              </Text>
            </View>
          )}
        </View>
      )}

      {/* ── Trend view ── */}
      {viewMode === 'trend' && (
        loadingTrend ? (
          <View style={vt.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <View style={{ gap: 16 }}>
            {/* Total score over time */}
            <View style={[vt.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[vt.sectionTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
                Total Score Over Time
              </Text>
              <Text style={[vt.sectionSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                {fmtDate(trendDetails[0]?.assessmentDate ?? '')} → {fmtDate(trendDetails[trendDetails.length - 1]?.assessmentDate ?? '')}
              </Text>
              {trendLineData.length < 2 ? (
                <View style={vt.incompleteNotice}>
                  <Feather name="alert-circle" size={14} color={colors.mutedForeground} />
                  <Text style={[vt.incompleteTxt, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                    Not enough scored assessments to draw a trend.
                  </Text>
                </View>
              ) : (
                <>
                  <TrendChart data={trendLineData} colors={colors} />
                  {trendSkippedCount > 0 && (
                    <View style={vt.incompleteNotice}>
                      <Feather name="info" size={12} color={colors.mutedForeground} />
                      <Text style={[vt.incompleteTxt, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                        {trendSkippedCount} assessment{trendSkippedCount > 1 ? 's' : ''} without scores excluded from chart.
                      </Text>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* Domain improvement summary */}
            <View style={[vt.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[vt.sectionTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
                Domain Improvement
              </Text>
              <Text style={[vt.sectionSub, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                First vs. most recent scored assessment
              </Text>
              {improvementSummary.length === 0 ? (
                <View style={vt.incompleteNotice}>
                  <Feather name="alert-circle" size={14} color={colors.mutedForeground} />
                  <Text style={[vt.incompleteTxt, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}>
                    Need at least two scored assessments to compare domains.
                  </Text>
                </View>
              ) : (
                <>
                  {/* Table header */}
                  <View style={[ir.row, { borderBottomColor: colors.border, borderBottomWidth: 1 }]}>
                    <Text style={[{ flex: 1, fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 }, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Domain</Text>
                    <Text style={[{ width: 28, textAlign: 'center', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 }, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>First</Text>
                    <Text style={[{ width: 28, textAlign: 'center', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 }, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Last</Text>
                    <Text style={[{ width: 44, textAlign: 'right', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 }, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Δ</Text>
                  </View>
                  {improvementSummary.map((row) => (
                    <ImprovementRow
                      key={row.id}
                      label={row.label}
                      delta={row.delta}
                      first={row.firstTotal}
                      last={row.lastTotal}
                      colors={colors}
                    />
                  ))}
                </>
              )}
            </View>
          </View>
        )
      )}

      {/* New / Edit Assessment modal (mounted in the main ScrollView tree) */}
      <NewAssessmentModal
        visible={modalOpen}
        mode={editingId != null ? 'edit' : 'create'}
        colors={colors}
        insets={insets}
        formDate={formDate}
        formNotes={formNotes}
        scores={scores}
        saving={saving}
        onChangeDate={setFormDate}
        onChangeNotes={setFormNotes}
        onChangeScore={updateScore}
        onClose={closeModal}
        onSubmit={handleSubmit}
      />
    </ScrollView>
  );
}

const vt = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 60, gap: 10 },
  center: { paddingVertical: 40, alignItems: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10, paddingTop: 60 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 17 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  emptyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 11, borderRadius: 12, marginTop: 4 },
  emptyBtnTxt: { color: '#fff', fontSize: 15 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  addBtnTxt: { color: '#fff', fontSize: 13 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14 },
  sectionTitle: { fontSize: 15, marginBottom: 2 },
  sectionSub: { fontSize: 12, marginBottom: 4 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 8 },
  loadingTxt: { fontSize: 13 },
  incompleteNotice: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 8 },
  incompleteTxt: { fontSize: 12, flex: 1, lineHeight: 16 },
});

function emptyScores(): ScoreMap {
  return Object.fromEntries(
    VBMAPP_DOMAINS.map((d) => [d.id, { level1: 0, level2: 0, level3: 0 }])
  );
}

function NewAssessmentModal({
  visible, mode, colors, insets, formDate, formNotes, scores, saving,
  onChangeDate, onChangeNotes, onChangeScore, onClose, onSubmit,
}: ModalProps) {
  const isEdit = mode === 'edit';
  const inputBase = {
    backgroundColor: colors.muted,
    color: colors.foreground,
    borderColor: colors.border,
    fontFamily: 'Inter_400Regular' as const,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <Pressable style={nm.backdrop} onPress={onClose} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={nm.avoidWrap}
      >
        <View style={[nm.sheet, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
          {/* Handle */}
          <View style={[nm.handle, { backgroundColor: colors.border }]} />

          {/* Header */}
          <View style={nm.header}>
            <Text style={[nm.title, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>
              {isEdit ? 'Edit Assessment' : 'New Assessment'}
            </Text>
            <Pressable onPress={onClose} hitSlop={12} style={[nm.closeBtn, { backgroundColor: colors.muted }]}>
              <Feather name="x" size={16} color={colors.mutedForeground} />
            </Pressable>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={nm.body}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Date */}
            <View style={nm.fieldWrap}>
              <Text style={[nm.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                Assessment Date
              </Text>
              <TextInput
                style={[nm.textInput, inputBase]}
                value={formDate}
                onChangeText={onChangeDate}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.mutedForeground}
                keyboardType="numeric"
                maxLength={10}
              />
            </View>

            {/* Notes */}
            <View style={nm.fieldWrap}>
              <Text style={[nm.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                Notes (optional)
              </Text>
              <TextInput
                style={[nm.textInput, nm.textInputMulti, inputBase]}
                value={formNotes}
                onChangeText={onChangeNotes}
                placeholder="Session context, observations…"
                placeholderTextColor={colors.mutedForeground}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />
            </View>

            {/* Domain Scores */}
            <View style={nm.fieldWrap}>
              <Text style={[nm.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
                Domain Scores (0–5 per level)
              </Text>
              {/* Column headers */}
              <View style={nm.scoreHeader}>
                <Text style={[nm.scoreHeaderTxt, { flex: 1, color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Domain</Text>
                {(['L1', 'L2', 'L3'] as const).map((k) => (
                  <View key={k} style={nm.scoreHeaderCell}>
                    <View style={[nm.levelDot, { backgroundColor: L_COLORS[k] }]} />
                    <Text style={[nm.scoreHeaderTxt, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>{k}</Text>
                  </View>
                ))}
              </View>
              {VBMAPP_DOMAINS.map((d) => (
                <ScoreInputRow
                  key={d.id}
                  label={d.label}
                  scores={scores[d.id] ?? { level1: 0, level2: 0, level3: 0 }}
                  onChange={(level, val) => onChangeScore(d.id, level, val)}
                  colors={colors}
                />
              ))}
            </View>
          </ScrollView>

          {/* Footer buttons */}
          <View style={[nm.footer, { borderTopColor: colors.border }]}>
            <Pressable
              onPress={onClose}
              disabled={saving}
              style={[nm.btn, nm.btnCancel, { backgroundColor: colors.muted }]}
            >
              <Text style={[nm.btnTxt, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onSubmit(); }}
              disabled={saving || !formDate}
              style={[nm.btn, nm.btnSave, { backgroundColor: saving || !formDate ? colors.muted : colors.primary }]}
            >
              {saving
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={[nm.btnTxt, { color: '#fff', fontFamily: 'Inter_600SemiBold' }]}>
                    {isEdit ? 'Update Assessment' : 'Save Assessment'}
                  </Text>
              }
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function clampScore(v: string): number {
  const n = parseInt(v, 10);
  if (isNaN(n)) return 0;
  return Math.max(0, Math.min(MAX_LEVEL, n));
}

function ScoreInputRow({
  label, scores, onChange, colors,
}: {
  label: string;
  scores: { level1: number; level2: number; level3: number };
  onChange: (level: 'level1' | 'level2' | 'level3', val: number) => void;
  colors: ReturnType<typeof useColors>;
}) {
  const mkInput = (level: 'level1' | 'level2' | 'level3', accent: string) => (
    <View style={si.cell}>
      <TextInput
        style={[si.input, { backgroundColor: colors.muted, color: colors.foreground, borderColor: colors.border, fontFamily: 'Inter_500Medium' }]}
        keyboardType="numeric"
        maxLength={1}
        value={String(scores[level])}
        onChangeText={(v) => onChange(level, clampScore(v))}
        selectTextOnFocus
      />
      <View style={[si.dot, { backgroundColor: accent }]} />
    </View>
  );
  return (
    <View style={si.row}>
      <Text style={[si.label, { color: colors.foreground, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
        {label}
      </Text>
      {mkInput('level1', L_COLORS.L1)}
      {mkInput('level2', L_COLORS.L2)}
      {mkInput('level3', L_COLORS.L3)}
    </View>
  );
}

const si = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  label: { flex: 1, fontSize: 12 },
  cell: { alignItems: 'center', gap: 2 },
  input: {
    width: 38, height: 32, textAlign: 'center', borderWidth: 1, borderRadius: 8,
    fontSize: 14,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
});

const nm = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  avoidWrap: { justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    maxHeight: '90%', minHeight: 320,
  },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 10, marginBottom: 4 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  title: { fontSize: 17 },
  closeBtn: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingBottom: 12, gap: 16 },
  fieldWrap: { gap: 6 },
  label: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  textInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  textInputMulti: { minHeight: 72, paddingTop: 10 },
  scoreHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  scoreHeaderCell: { width: 38, alignItems: 'center', flexDirection: 'column', gap: 2 },
  scoreHeaderTxt: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 },
  levelDot: { width: 6, height: 6, borderRadius: 3 },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  btn: { flex: 1, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnCancel: {},
  btnSave: {},
  btnTxt: { fontSize: 15 },
});
