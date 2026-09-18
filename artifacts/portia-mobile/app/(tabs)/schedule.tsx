import React, { useEffect, useMemo, useState } from 'react';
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
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { AppointmentFormModal } from '@/components/AppointmentFormModal';
import { useAuth, isPrivileged } from '@/contexts/AuthContext';
import { useColors } from '@/hooks/useColors';
import { api, APPOINTMENT_SERVICE_TYPES, APPOINTMENT_SERVICE_TYPE_LABELS, qk, type Appointment, type AppointmentServiceType, type Learner } from '@/lib/api';
import { zonedDateKey, zonedTimeLabel } from '@/lib/scheduleTime';

type ViewMode = 'day' | 'week' | 'upcoming';
type ScheduleRow =
  | { kind: 'heading'; id: string; label: string }
  | { kind: 'appointment'; id: string; appointment: Appointment };

function startOfDay(date: Date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function startOfWeek(date: Date) {
  const result = startOfDay(date);
  const weekday = result.getDay();
  result.setDate(result.getDate() - (weekday === 0 ? 6 : weekday - 1));
  return result;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function rangeFor(mode: ViewMode, anchor: Date) {
  const from = mode === 'week' ? startOfWeek(anchor) : mode === 'upcoming' ? new Date() : startOfDay(anchor);
  const to = mode === 'week' ? addDays(from, 7) : mode === 'upcoming' ? addDays(from, 30) : addDays(from, 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

function dateLabel(mode: ViewMode, anchor: Date) {
  if (mode === 'upcoming') return 'Next 30 days';
  if (mode === 'day') {
    return anchor.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const from = startOfWeek(anchor);
  const to = addDays(from, 6);
  return `${from.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${to.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

function dayHeading(dateKey: string) {
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

function AppointmentCard({
  appointment,
  colors,
  onPress,
}: {
  appointment: Appointment;
  colors: ReturnType<typeof useColors>;
  onPress: () => void;
}) {
  const cancelled = appointment.status === 'cancelled';
  const completed = appointment.status === 'completed';
  return (
    <Pressable
      onPress={onPress}
      testID={`appointment-${appointment.id}`}
      style={({ pressed }) => [
        s.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        pressed && { opacity: 0.78 },
      ]}
    >
      <View style={[s.timeRail, { backgroundColor: cancelled ? colors.mutedForeground : completed ? colors.secondary : colors.primary }]} />
      <View style={s.timeColumn}>
        <Text style={[s.time, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>{zonedTimeLabel(appointment.startsAt, appointment.timezone)}</Text>
        <Text style={[s.endTime, { color: colors.mutedForeground }]}>{zonedTimeLabel(appointment.endsAt, appointment.timezone)}</Text>
      </View>
      <View style={s.cardBody}>
        <View style={s.cardTitleRow}>
          <Text style={[s.cardTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]} numberOfLines={1}>{appointment.title}</Text>
          {appointment.status !== 'scheduled' && (
            <View style={[s.status, { backgroundColor: colors.muted }]}>
              <Text style={[s.statusText, { color: colors.mutedForeground }]}>{appointment.status}</Text>
            </View>
          )}
        </View>
        <Text style={[s.serviceType, { color: colors.mutedForeground }]}>{APPOINTMENT_SERVICE_TYPE_LABELS[appointment.serviceType]}</Text>
        <Text style={[s.learner, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>{appointment.learnerName} · {appointment.timezone}</Text>
        <View style={s.metaRow}>
          <Feather name={appointment.location?.startsWith('http') ? 'video' : 'map-pin'} size={12} color={colors.mutedForeground} />
          <Text style={[s.meta, { color: colors.mutedForeground }]} numberOfLines={1}>
            {appointment.location || 'Location not set'}
          </Text>
        </View>
        <View style={s.metaRow}>
          <Feather name="users" size={12} color={colors.mutedForeground} />
          <Text style={[s.meta, { color: colors.mutedForeground }]} numberOfLines={1}>
            {appointment.participants.map(person => [person.firstName, person.lastName].filter(Boolean).join(' ') || person.email).join(', ') || 'No participants'}
          </Text>
        </View>
      </View>
      <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}

export default function ScheduleScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ learnerId?: string }>();
  const { user } = useAuth();
  const canManage = isPrivileged(user?.role ?? '');
  const [mode, setMode] = useState<ViewMode>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [learnerId, setLearnerId] = useState<number | undefined>(() => {
    const parsed = Number(params.learnerId);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  });
  const [serviceTypes, setServiceTypes] = useState<AppointmentServiceType[]>([]);
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [showForm, setShowForm] = useState(false);
  const range = useMemo(() => rangeFor(mode, anchor), [anchor, mode]);

  useEffect(() => {
    const parsed = Number(params.learnerId);
    if (Number.isFinite(parsed) && parsed > 0) setLearnerId(parsed);
  }, [params.learnerId]);

  const learnerQuery = useQuery({
    queryKey: qk.learners(),
    queryFn: () => api.learners.list(),
  });
  const appointmentQuery = useQuery({
    queryKey: qk.appointments(range.from, range.to, learnerId, serviceTypes),
    queryFn: () => api.appointments.list({ ...range, learnerId, serviceTypes }),
  });
  const appointments = useMemo(
    () => [...(appointmentQuery.data?.appointments ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [appointmentQuery.data?.appointments],
  );
  const rows = useMemo<ScheduleRow[]>(() => {
    const result: ScheduleRow[] = [];
    let currentDay = '';
    appointments.forEach(appointment => {
      const day = zonedDateKey(appointment.startsAt, appointment.timezone);
      if (mode !== 'day' && day !== currentDay) {
        currentDay = day;
        result.push({ kind: 'heading', id: `heading-${day}`, label: dayHeading(day) });
      }
      result.push({ kind: 'appointment', id: appointment.id, appointment });
    });
    return result;
  }, [appointments, mode]);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 100 : insets.bottom + 90;
  function move(direction: number) {
    const amount = mode === 'week' ? 7 : 1;
    setAnchor(date => addDays(date, direction * amount));
    Haptics.selectionAsync();
  }
  function refreshAll() {
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    queryClient.invalidateQueries({ queryKey: ['learner-appointments'] });
  }
  function toggleServiceType(serviceType: AppointmentServiceType) {
    setServiceTypes(current => current.includes(serviceType)
      ? current.filter(value => value !== serviceType)
      : [...current, serviceType]);
    Haptics.selectionAsync();
  }

  return (
    <View style={[s.root, { backgroundColor: colors.background }]}>
      <View style={[s.header, { paddingTop: topPad + 10, borderBottomColor: colors.border }]}>
        <View style={s.titleRow}>
          <View>
            <Text style={[s.title, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}>Schedule</Text>
            <Text style={[s.subtitle, { color: colors.mutedForeground }]}>Appointments across your care team</Text>
          </View>
          {canManage && (
            <Pressable
              testID="create-appointment"
              onPress={() => { setSelected(null); setShowForm(true); }}
              style={[s.addButton, { backgroundColor: colors.primary }]}
            >
              <Feather name="plus" size={21} color={colors.primaryForeground} />
            </Pressable>
          )}
        </View>
        <View style={[s.viewPicker, { backgroundColor: colors.muted }]}>
          {(['day', 'week', 'upcoming'] as const).map(option => (
            <Pressable
              key={option}
              testID={`schedule-view-${option}`}
              onPress={() => setMode(option)}
              style={[s.viewOption, mode === option && { backgroundColor: colors.card }]}
            >
              <Text style={{ color: mode === option ? colors.foreground : colors.mutedForeground, fontFamily: mode === option ? 'Inter_600SemiBold' : 'Inter_400Regular' }}>
                {option[0].toUpperCase() + option.slice(1)}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={s.dateControls}>
          {mode !== 'upcoming' ? (
            <Pressable onPress={() => move(-1)} style={s.controlButton}><Feather name="chevron-left" size={21} color={colors.foreground} /></Pressable>
          ) : <View style={s.controlButton} />}
          <Pressable onPress={() => setAnchor(new Date())}>
            <Text style={[s.dateTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>{dateLabel(mode, anchor)}</Text>
          </Pressable>
          {mode !== 'upcoming' ? (
            <Pressable onPress={() => move(1)} style={s.controlButton}><Feather name="chevron-right" size={21} color={colors.foreground} /></Pressable>
          ) : <View style={s.controlButton} />}
        </View>
        <FlatList
          horizontal
          data={[{ id: undefined, name: 'All learners' } as { id: number | undefined; name: string }, ...((learnerQuery.data?.learners ?? []) as Learner[])]}
          keyExtractor={item => String(item.id ?? 'all')}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.filters}
          renderItem={({ item }) => {
            const active = learnerId === item.id;
            return (
              <Pressable onPress={() => setLearnerId(item.id)} style={[s.filterChip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}>
                <Text style={{ color: active ? colors.primaryForeground : colors.foreground, fontFamily: 'Inter_500Medium', fontSize: 13 }}>{item.name}</Text>
              </Pressable>
            );
          }}
        />
        <View style={s.serviceFilterHeader}>
          <Text style={[s.filterLabel, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            Services{serviceTypes.length ? ` · ${serviceTypes.length} selected` : ''}
          </Text>
          {serviceTypes.length > 0 && (
            <Pressable testID="clear-service-filters" onPress={() => setServiceTypes([])}>
              <Text style={[s.clearFilter, { color: colors.primary, fontFamily: 'Inter_600SemiBold' }]}>Clear</Text>
            </Pressable>
          )}
        </View>
        <FlatList
          horizontal
          data={APPOINTMENT_SERVICE_TYPES}
          keyExtractor={item => item}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.filters}
          renderItem={({ item }) => {
            const active = serviceTypes.includes(item);
            return (
              <Pressable
                testID={`filter-service-${item}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => toggleServiceType(item)}
                style={[s.filterChip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
              >
                <Text style={{ color: active ? colors.primaryForeground : colors.foreground, fontFamily: 'Inter_500Medium', fontSize: 13 }}>
                  {APPOINTMENT_SERVICE_TYPE_LABELS[item]}
                </Text>
              </Pressable>
            );
          }}
        />
      </View>
      {appointmentQuery.isLoading ? (
        <View style={s.center}><ActivityIndicator size="large" color={colors.primary} /></View>
      ) : appointmentQuery.isError ? (
        <View style={s.center}>
          <Feather name="alert-circle" size={30} color={colors.destructive} />
          <Text style={[s.emptyTitle, { color: colors.foreground }]}>Schedule unavailable</Text>
          <Text style={[s.emptyBody, { color: colors.mutedForeground }]}>{appointmentQuery.error instanceof Error ? appointmentQuery.error.message : 'Please try again.'}</Text>
          <Pressable onPress={() => appointmentQuery.refetch()} style={[s.retry, { backgroundColor: colors.primary }]}><Text style={{ color: colors.primaryForeground }}>Retry</Text></Pressable>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={item => item.id}
          contentContainerStyle={[s.list, rows.length === 0 && s.listEmpty, { paddingBottom: bottomPad }]}
          scrollEnabled={rows.length > 0}
          refreshControl={<RefreshControl refreshing={appointmentQuery.isRefetching} onRefresh={() => appointmentQuery.refetch()} tintColor={colors.primary} />}
          renderItem={({ item }) => item.kind === 'heading' ? (
            <Text style={[s.dayHeading, { color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }]}>{item.label}</Text>
          ) : (
            <AppointmentCard
              appointment={item.appointment}
              colors={colors}
              onPress={() => { setSelected(item.appointment); setShowForm(true); }}
            />
          )}
          ListEmptyComponent={
            <View style={s.center}>
              <View style={[s.emptyIcon, { backgroundColor: colors.muted }]}><Feather name="calendar" size={26} color={colors.mutedForeground} /></View>
               <Text style={[s.emptyTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
                 {serviceTypes.length ? 'No appointments match these services' : 'No appointments'}
               </Text>
               <Text style={[s.emptyBody, { color: colors.mutedForeground }]}>
                 {serviceTypes.length ? 'Clear or change the service filters to see other appointments.' : 'Nothing is scheduled for this date range.'}
               </Text>
               {serviceTypes.length > 0 && (
                 <Pressable onPress={() => setServiceTypes([])} style={[s.retry, { backgroundColor: colors.primary }]}>
                   <Text style={{ color: colors.primaryForeground }}>Clear service filters</Text>
                 </Pressable>
               )}
            </View>
          }
        />
      )}
      <AppointmentFormModal
        key={`${selected?.id ?? 'new'}-${showForm ? 'open' : 'closed'}`}
        visible={showForm}
        appointment={selected}
        appointments={appointments}
        initialLearnerId={learnerId}
        readOnly={!canManage}
        onClose={() => setShowForm(false)}
        onSaved={refreshAll}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: 1, gap: 11 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 28, letterSpacing: -0.5 },
  subtitle: { fontSize: 13, marginTop: 1 },
  addButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  viewPicker: { flexDirection: 'row', borderRadius: 11, padding: 3 },
  viewOption: { flex: 1, minHeight: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  dateControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  controlButton: { width: 38, height: 34, alignItems: 'center', justifyContent: 'center' },
  dateTitle: { fontSize: 15 },
  filters: { gap: 7 },
  serviceFilterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  filterLabel: { fontSize: 13 },
  clearFilter: { fontSize: 13 },
  filterChip: { height: 34, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 17, borderWidth: 1 },
  list: { padding: 16, gap: 10 },
  listEmpty: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 17, textAlign: 'center' },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  retry: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20 },
  dayHeading: { fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase', marginTop: 7, marginBottom: -2 },
  card: { minHeight: 94, borderRadius: 15, borderWidth: 1, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, overflow: 'hidden' },
  timeRail: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
  timeColumn: { width: 58 },
  time: { fontSize: 13 },
  endTime: { fontSize: 11, marginTop: 3 },
  cardBody: { flex: 1, gap: 3 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { flex: 1, fontSize: 15 },
  serviceType: { fontSize: 11, marginTop: 1, textTransform: 'uppercase', letterSpacing: 0.5 },
  learner: { fontSize: 13 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  meta: { flex: 1, fontSize: 11 },
  status: { borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
  statusText: { fontSize: 9, textTransform: 'uppercase', fontFamily: 'Inter_600SemiBold' },
});