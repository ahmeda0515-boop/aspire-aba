import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { api, APPOINTMENT_SERVICE_TYPE_LABELS, qk } from '@/lib/api';
import { zonedDateTimeLabel } from '@/lib/scheduleTime';

export function LearnerUpcomingAppointments({ learnerId }: { learnerId: number }) {
  const colors = useColors();
  const router = useRouter();
  const from = new Date();
  const to = new Date(from);
  to.setDate(to.getDate() + 30);
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  const query = useQuery({
    queryKey: qk.learnerAppointments(learnerId, fromIso.slice(0, 10), toIso.slice(0, 10)),
    queryFn: () => api.appointments.listForLearner(learnerId, { from: fromIso, to: toIso }),
    enabled: learnerId > 0,
    staleTime: 60_000,
  });
  const appointments = [...(query.data?.appointments ?? [])]
    .filter(item => item.status === 'scheduled')
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 3);

  function openSchedule() {
    router.push({ pathname: '/(tabs)/schedule', params: { learnerId: String(learnerId) } });
  }

  return (
    <View style={[s.wrap, { borderBottomColor: colors.border }]}>
      <View style={s.headingRow}>
        <View style={s.headingLeft}>
          <Feather name="calendar" size={14} color={colors.primary} />
          <Text style={[s.heading, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>Upcoming</Text>
        </View>
        <Pressable onPress={openSchedule} hitSlop={8} style={s.link}>
          <Text style={[s.linkText, { color: colors.primary, fontFamily: 'Inter_500Medium' }]}>Schedule</Text>
          <Feather name="chevron-right" size={14} color={colors.primary} />
        </Pressable>
      </View>
      {query.isLoading ? (
        <ActivityIndicator color={colors.primary} size="small" style={s.loader} />
      ) : query.isError ? (
        <Pressable onPress={() => query.refetch()}>
          <Text style={[s.message, { color: colors.destructive }]}>Could not load appointments. Tap to retry.</Text>
        </Pressable>
      ) : appointments.length === 0 ? (
        <Text style={[s.message, { color: colors.mutedForeground }]}>No appointments in the next 30 days.</Text>
      ) : (
        <View style={s.items}>
          {appointments.map(appointment => (
            <Pressable key={appointment.id} onPress={openSchedule} style={[s.item, { backgroundColor: colors.muted }]}>
              <View style={[s.dot, { backgroundColor: colors.primary }]} />
              <View style={s.itemBody}>
                <Text style={[s.itemTitle, { color: colors.foreground, fontFamily: 'Inter_500Medium' }]} numberOfLines={1}>{appointment.title}</Text>
                <Text style={[s.itemType, { color: colors.mutedForeground }]}>{APPOINTMENT_SERVICE_TYPE_LABELS[appointment.serviceType]}</Text>
                <Text style={[s.itemDate, { color: colors.mutedForeground }]}>{zonedDateTimeLabel(appointment.startsAt, appointment.timezone)} · {appointment.timezone}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, gap: 8 },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headingLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: { fontSize: 14 },
  link: { flexDirection: 'row', alignItems: 'center' },
  linkText: { fontSize: 13 },
  loader: { alignSelf: 'flex-start', marginVertical: 5 },
  message: { fontSize: 12 },
  items: { gap: 6 },
  item: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  dot: { width: 4, height: 28, borderRadius: 2, marginRight: 9 },
  itemBody: { flex: 1 },
  itemTitle: { fontSize: 13 },
  itemType: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 1 },
  itemDate: { fontSize: 11, marginTop: 1 },
});