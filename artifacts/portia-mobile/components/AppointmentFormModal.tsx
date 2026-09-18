import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@/hooks/useColors';
import {
  api,
  APPOINTMENT_SERVICE_TYPES,
  APPOINTMENT_SERVICE_TYPE_LABELS,
  appointmentOverlaps,
  type Appointment,
  type AppointmentRecurrence,
  type AppointmentScope,
  type AppointmentServiceType,
  type UpdateAppointmentInput,
  type Learner,
  type TeamMember,
} from '@/lib/api';
import { zonedDateTimeToIso, zonedInputParts } from '@/lib/scheduleTime';

type Props = {
  visible: boolean;
  appointment?: Appointment | null;
  appointments: Appointment[];
  initialLearnerId?: number;
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
};

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function localParts(date: Date) {
  return {
    day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

const WEEKDAYS = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
] as const;

function weekdayForDate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function defaultLocalRange() {
  const start = new Date();
  start.setMinutes(Math.ceil(start.getMinutes() / 30) * 30, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: localParts(start), end: localParts(end) };
}

function displayName(member: TeamMember) {
  return [member.firstName, member.lastName].filter(Boolean).join(' ') || member.email || member.id;
}

function sameIds(left: string[], right: string[]) {
  const leftSorted = [...left].sort();
  const rightSorted = [...right].sort();
  return leftSorted.length === rightSorted.length &&
    leftSorted.every((id, index) => id === rightSorted[index]);
}

export function AppointmentFormModal({
  visible,
  appointment,
  appointments,
  initialLearnerId,
  readOnly = false,
  onClose,
  onSaved,
}: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const defaultTimezone = appointment?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  const localDefaults = defaultLocalRange();
  const startDefault = appointment
    ? zonedInputParts(appointment.startsAt, defaultTimezone)
    : localDefaults.start;
  const endDefault = appointment
    ? zonedInputParts(appointment.endsAt, defaultTimezone)
    : localDefaults.end;
  const [learners, setLearners] = useState<Learner[]>(
    appointment ? [{
      id: appointment.learnerId,
      name: appointment.learnerName,
      dateOfBirth: null,
      diagnosis: null,
      notes: null,
      createdAt: '',
    }] : [],
  );
  const [members, setMembers] = useState<TeamMember[]>(
    appointment?.participants.map(person => ({
      ...person,
      profileImageUrl: null,
      status: 'active',
    })) ?? [],
  );
  const [learnerId, setLearnerId] = useState(appointment?.learnerId ?? initialLearnerId ?? 0);
  const [serviceType, setServiceType] = useState<AppointmentServiceType>(appointment?.serviceType ?? 'direct_therapy');
  const [participantIds, setParticipantIds] = useState<string[]>(appointment?.participants.map(p => p.id) ?? []);
  const [title, setTitle] = useState(appointment?.title ?? APPOINTMENT_SERVICE_TYPE_LABELS.direct_therapy);
  const [day, setDay] = useState(startDefault.day);
  const [endDay, setEndDay] = useState(endDefault.day);
  const [startTime, setStartTime] = useState(startDefault.time);
  const [endTime, setEndTime] = useState(endDefault.time);
  const [timezone, setTimezone] = useState(defaultTimezone);
  const [location, setLocation] = useState(appointment?.location ?? '');
  const [notes, setNotes] = useState(appointment?.notes ?? '');
  const [recurrence, setRecurrence] = useState<AppointmentRecurrence>('none');
  const [recurrenceUntil, setRecurrenceUntil] = useState('');
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState<number[]>([
    weekdayForDate(startDefault.day),
  ]);
  const [scope, setScope] = useState<AppointmentScope>('occurrence');
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setLoadError(null);
    api.learners.list()
      .then(result => setLearners(result.learners))
      .catch(error => {
        if (!readOnly) setLoadError(error instanceof Error ? error.message : 'Unable to load learners.');
      });
    api.team.list()
      .then(result => setMembers(result.members.filter(member => member.status === 'active')))
      .catch(error => {
        if (!readOnly) setLoadError(error instanceof Error ? error.message : 'Unable to load team members.');
      });
  }, [readOnly, visible]);

  useEffect(() => {
    if (!visible) return;
    const nextTimezone = appointment?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    const nextDefaults = defaultLocalRange();
    const nextStart = appointment
      ? zonedInputParts(appointment.startsAt, nextTimezone)
      : nextDefaults.start;
    const nextEnd = appointment
      ? zonedInputParts(appointment.endsAt, nextTimezone)
      : nextDefaults.end;
    setLearnerId(appointment?.learnerId ?? initialLearnerId ?? 0);
    setServiceType(appointment?.serviceType ?? 'direct_therapy');
    setParticipantIds(appointment?.participants.map(person => person.id) ?? []);
    setTitle(appointment?.title ?? APPOINTMENT_SERVICE_TYPE_LABELS.direct_therapy);
    setDay(nextStart.day);
    setEndDay(nextEnd.day);
    setStartTime(nextStart.time);
    setEndTime(nextEnd.time);
    setTimezone(nextTimezone);
    setLocation(appointment?.location ?? '');
    setNotes(appointment?.notes ?? '');
    setRecurrence('none');
    setRecurrenceUntil('');
    setRecurrenceWeekdays(appointment?.recurrenceWeekdays?.length
      ? appointment.recurrenceWeekdays
      : [weekdayForDate(nextStart.day)]);
    setScope('occurrence');
  }, [appointment?.id, initialLearnerId, visible]);

  const startsAt = zonedDateTimeToIso(day, startTime, timezone);
  const endsAt = zonedDateTimeToIso(endDay, endTime, timezone);
  const invalidDateTime = !startsAt || !endsAt
    ? 'Enter valid dates, times, and an IANA timezone. Daylight-saving skipped or repeated times are not allowed.'
    : new Date(endsAt) <= new Date(startsAt)
      ? 'End must be after start.'
      : null;
  const conflicts = useMemo(() => {
    if (!startsAt || !endsAt) return [];
    return appointments.filter(other => {
      if (other.id === appointment?.id || other.status === 'cancelled') return false;
      const sharesPerson = other.learnerId === learnerId
        || other.participants.some(person => participantIds.includes(person.id));
      return sharesPerson && appointmentOverlaps(startsAt, endsAt, other);
    });
  }, [appointment?.id, appointments, endsAt, learnerId, participantIds, startsAt]);

  async function save() {
    if (!learnerId || participantIds.length === 0 || !title.trim()) {
      Alert.alert('Missing details', 'Choose a learner and at least one team member, then enter a title.');
      return;
    }
    if (invalidDateTime || !startsAt || !endsAt) {
      Alert.alert('Check date and time', invalidDateTime ?? 'Check the appointment date and time.');
      return;
    }
    if (recurrence === 'weekly' && (!recurrenceUntil || recurrenceUntil < day)) {
      Alert.alert('Check recurrence', 'Enter a recurrence end date on or after the appointment date.');
      return;
    }
    if (recurrence === 'weekly' && recurrenceWeekdays.length === 0) {
      Alert.alert('Check recurrence', 'Choose at least one weekday for the weekly series.');
      return;
    }
    setSaving(true);
    try {
      const data = {
        learnerId,
        serviceType,
        title: title.trim(),
        startsAt,
        endsAt,
        timezone: timezone.trim(),
        location: location.trim() || undefined,
        notes: notes.trim() || undefined,
        participantIds,
      };
      if (appointment) {
        const changes: UpdateAppointmentInput = { scope };
        if (learnerId !== appointment.learnerId) changes.learnerId = learnerId;
        if (serviceType !== appointment.serviceType) changes.serviceType = serviceType;
        if (!sameIds(participantIds, appointment.participants.map(person => person.id))) {
          changes.participantIds = participantIds;
        }
        if (title.trim() !== appointment.title) changes.title = title.trim();
        if (Date.parse(startsAt) !== Date.parse(appointment.startsAt)) changes.startsAt = startsAt;
        if (Date.parse(endsAt) !== Date.parse(appointment.endsAt)) changes.endsAt = endsAt;
        if (timezone.trim() !== appointment.timezone) changes.timezone = timezone.trim();
        if (location.trim() !== (appointment.location ?? '')) changes.location = location.trim();
        if (notes.trim() !== (appointment.notes ?? '')) changes.notes = notes.trim();
        await api.appointments.update(appointment.id, changes);
      } else await api.appointments.create({
        ...data,
        recurrence,
        ...(recurrence === 'weekly' ? { recurrenceUntil } : {}),
        ...(recurrence === 'weekly' ? { recurrenceWeekdays } : {}),
      });
      onSaved();
      onClose();
    } catch (error) {
      Alert.alert('Unable to save', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(status: 'completed' | 'cancelled') {
    if (!appointment) return;
    setSaving(true);
    try {
       await api.appointments.update(appointment.id, { status, scope: status === 'completed' ? 'occurrence' : scope });
      onSaved();
      onClose();
    } catch (error) {
      Alert.alert('Unable to update', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!appointment) return;
    const detail = scope === 'occurrence'
      ? 'Only this visit will be deleted.'
      : scope === 'future'
        ? 'This visit and later non-completed visits will be deleted. Completed visits stay unchanged.'
        : 'Every non-completed visit in this series will be deleted. Completed visits stay unchanged.';
    Alert.alert('Delete appointment?', `${detail} This cannot be undone.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setSaving(true);
          try {
             await api.appointments.delete(appointment.id, scope);
            onSaved();
            onClose();
          } catch (error) {
            Alert.alert('Unable to delete', error instanceof Error ? error.message : 'Please try again.');
          } finally {
            setSaving(false);
          }
        },
      },
    ]);
  }

  const disabled = readOnly || saving;
  const scopeDetail = scope === 'occurrence'
    ? 'Only this visit will change.'
    : scope === 'future'
      ? 'This visit and later non-completed visits will change.'
      : 'All non-completed visits in the series will change. Completed visits stay unchanged.';
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[s.root, { backgroundColor: colors.background }]}>
        <View style={[s.header, { paddingTop: Platform.OS === 'web' ? 20 : insets.top + 8, borderBottomColor: colors.border }]}>
          <Pressable onPress={onClose} style={s.iconButton} testID="appointment-close">
            <Feather name="x" size={22} color={colors.foreground} />
          </Pressable>
          <View style={s.headerText}>
            <Text style={[s.heading, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
              {appointment ? 'Appointment' : 'New appointment'}
            </Text>
            {readOnly && <Text style={[s.readOnly, { color: colors.mutedForeground }]}>View only</Text>}
          </View>
          {!readOnly ? (
            <Pressable onPress={save} disabled={saving} style={s.iconButton} testID="appointment-save">
              {saving ? <ActivityIndicator color={colors.primary} /> : <Feather name="check" size={22} color={colors.primary} />}
            </Pressable>
          ) : <View style={s.iconButton} />}
        </View>
        <KeyboardAwareScrollViewCompat
          style={s.scroll}
          contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 32 }]}
          bottomOffset={70}
          keyboardShouldPersistTaps="handled"
        >
          {loadError && <Text style={[s.error, { color: colors.destructive }]}>{loadError}</Text>}
          <Text style={[s.label, { color: colors.mutedForeground }]}>LEARNER</Text>
          <View style={s.chips}>
            {learners.map(learner => (
              <Pressable
                key={learner.id}
                disabled={disabled}
                onPress={() => setLearnerId(learner.id)}
                style={[s.chip, { borderColor: learnerId === learner.id ? colors.primary : colors.border, backgroundColor: learnerId === learner.id ? colors.primary + '18' : colors.card }]}
              >
                <Text style={{ color: learnerId === learner.id ? colors.primary : colors.foreground, fontFamily: 'Inter_500Medium' }}>{learner.name}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={[s.label, { color: colors.mutedForeground }]}>SERVICE TYPE</Text>
          <View style={s.chips}>
            {APPOINTMENT_SERVICE_TYPES.map(type => {
              const selected = serviceType === type;
              return (
                <Pressable
                  key={type}
                  disabled={disabled}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled }}
                  onPress={() => {
                    const currentLabel = APPOINTMENT_SERVICE_TYPE_LABELS[serviceType];
                    setServiceType(type);
                    if (!title.trim() || title.trim() === currentLabel) {
                      setTitle(APPOINTMENT_SERVICE_TYPE_LABELS[type]);
                    }
                  }}
                  style={[s.chip, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary + '18' : colors.card }]}
                >
                  {selected && <Feather name="check" size={14} color={colors.primary} />}
                  <Text style={{ color: selected ? colors.primary : colors.foreground }}>{APPOINTMENT_SERVICE_TYPE_LABELS[type]}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[s.label, { color: colors.mutedForeground }]}>TEAM MEMBERS · SELECT ONE OR MORE</Text>
          <View style={s.chips}>
            {members.map(member => {
              const selected = participantIds.includes(member.id);
              return (
                <Pressable
                  key={member.id}
                  disabled={disabled}
                  onPress={() => setParticipantIds(ids => selected ? ids.filter(id => id !== member.id) : [...ids, member.id])}
                  style={[s.chip, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary + '18' : colors.card }]}
                >
                  {selected && <Feather name="check" size={14} color={colors.primary} />}
                  <Text style={{ color: selected ? colors.primary : colors.foreground }}>{displayName(member)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Field label="APPOINTMENT TITLE" value={title} onChangeText={setTitle} editable={!disabled} colors={colors} placeholder="Add a helpful detail" />
          <Field label="DATE · YYYY-MM-DD" value={day} onChangeText={setDay} editable={!disabled} colors={colors} placeholder="2026-06-15" keyboardType="numbers-and-punctuation" />
          <View style={s.row}>
            <View style={s.flex}><Field label="START · HH:MM" value={startTime} onChangeText={setStartTime} editable={!disabled} colors={colors} placeholder="09:00" keyboardType="numbers-and-punctuation" /></View>
            <View style={s.flex}><Field label="END DATE · YYYY-MM-DD" value={endDay} onChangeText={setEndDay} editable={!disabled} colors={colors} placeholder={day} keyboardType="numbers-and-punctuation" /></View>
          </View>
          <Field label="END · HH:MM" value={endTime} onChangeText={setEndTime} editable={!disabled} colors={colors} placeholder="10:00" keyboardType="numbers-and-punctuation" />
          {invalidDateTime && !disabled && <Text style={[s.error, { color: colors.destructive }]}>{invalidDateTime}</Text>}
          {conflicts.length > 0 && (
            <View style={[s.conflict, { borderColor: colors.destructive, backgroundColor: colors.destructive + '10' }]}>
              <Feather name="alert-triangle" size={18} color={colors.destructive} />
              <View style={s.flex}>
                <Text style={[s.conflictTitle, { color: colors.destructive }]}>Scheduling conflict</Text>
                <Text style={[s.conflictBody, { color: colors.foreground }]}>
                  Overlaps {conflicts.slice(0, 2).map(item => `${item.title} (${item.learnerName})`).join(', ')}
                  {conflicts.length > 2 ? ` and ${conflicts.length - 2} more` : ''}.
                </Text>
              </View>
            </View>
          )}
          <Field label="TIMEZONE" value={timezone} onChangeText={setTimezone} editable={!disabled} colors={colors} placeholder="America/Chicago" autoCapitalize="none" />
          <Field label="LOCATION OR LINK" value={location} onChangeText={setLocation} editable={!disabled} colors={colors} placeholder="Clinic room or video link" autoCapitalize="none" />
          <Field label="NOTES" value={notes} onChangeText={setNotes} editable={!disabled} colors={colors} placeholder="Optional details" multiline />
          {!appointment && (
            <>
              <Text style={[s.label, { color: colors.mutedForeground }]}>RECURRENCE</Text>
              <View style={s.segment}>
                {(['none', 'weekly'] as const).map(option => (
                  <Pressable key={option} onPress={() => setRecurrence(option)} style={[s.segmentButton, { backgroundColor: recurrence === option ? colors.primary : colors.muted }]}>
                    <Text style={{ color: recurrence === option ? colors.primaryForeground : colors.foreground, fontFamily: 'Inter_500Medium' }}>{option === 'none' ? 'Does not repeat' : 'Weekly'}</Text>
                  </Pressable>
                ))}
              </View>
              {recurrence === 'weekly' && <Field label="RECURRENCE END · YYYY-MM-DD" value={recurrenceUntil} onChangeText={setRecurrenceUntil} editable colors={colors} placeholder={day} keyboardType="numbers-and-punctuation" />}
              {recurrence === 'weekly' && (
                <View style={s.field}>
                  <Text style={[s.label, { color: colors.mutedForeground }]}>REPEAT ON</Text>
                  <View style={s.chips}>
                    {WEEKDAYS.map(weekday => {
                      const selected = recurrenceWeekdays.includes(weekday.value);
                      return (
                        <Pressable
                          key={weekday.value}
                          disabled={disabled}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected, disabled }}
                          onPress={() => setRecurrenceWeekdays(days => selected
                            ? days.filter(value => value !== weekday.value)
                            : [...days, weekday.value])}
                          style={[s.chip, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary + '18' : colors.card }]}
                        >
                          {selected && <Feather name="check" size={14} color={colors.primary} />}
                          <Text style={{ color: selected ? colors.primary : colors.foreground }}>{weekday.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}
            </>
          )}
          {appointment && !readOnly && (
            <>
            {appointment.recurrenceSeriesId && (
              <View style={[s.scopeBox, { borderColor: colors.border, backgroundColor: colors.muted }]}>
                <Text style={[s.label, { color: colors.mutedForeground }]}>APPLY CHANGES TO</Text>
                <View style={s.scopeOptions}>
                  {([
                    ['occurrence', 'This visit'],
                    ...(appointment.status === 'completed' ? [] : [['future', 'This + future'], ['series', 'Full series']]),
                  ] as [AppointmentScope, string][]).map(([value, label]) => (
                    <Pressable key={value} testID={`appointment-scope-${value}`} onPress={() => setScope(value)} style={[s.scopeOption, { borderColor: scope === value ? colors.primary : colors.border, backgroundColor: scope === value ? colors.primary + '18' : colors.card }]}>
                      <Text style={{ color: scope === value ? colors.primary : colors.foreground }}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={[s.scopeDetail, { color: colors.mutedForeground }]}>{scopeDetail}</Text>
              </View>
            )}
            <View style={s.actions}>
              {appointment.status === 'scheduled' && (
                <>
                  {scope === 'occurrence' && (
                    <Pressable onPress={() => changeStatus('completed')} style={[s.action, { borderColor: colors.primary }]}><Feather name="check-circle" size={17} color={colors.primary} /><Text style={{ color: colors.primary }}>Complete</Text></Pressable>
                  )}
                  <Pressable onPress={() => changeStatus('cancelled')} style={[s.action, { borderColor: colors.border }]}><Feather name="slash" size={17} color={colors.mutedForeground} /><Text style={{ color: colors.foreground }}>Cancel</Text></Pressable>
                </>
              )}
              <Pressable onPress={confirmDelete} style={[s.action, { borderColor: colors.destructive }]}><Feather name="trash-2" size={17} color={colors.destructive} /><Text style={{ color: colors.destructive }}>Delete</Text></Pressable>
            </View>
            </>
          )}
        </KeyboardAwareScrollViewCompat>
      </View>
    </Modal>
  );
}

function Field({ label, colors, multiline, ...props }: React.ComponentProps<typeof TextInput> & { label: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={s.field}>
      <Text style={[s.label, { color: colors.mutedForeground }]}>{label}</Text>
      <TextInput
        {...props}
        multiline={multiline}
        placeholderTextColor={colors.mutedForeground}
        style={[s.input, multiline && s.textarea, { color: colors.foreground, backgroundColor: colors.card, borderColor: colors.border }]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 12, borderBottomWidth: 1 },
  iconButton: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, alignItems: 'center' },
  heading: { fontSize: 17 },
  readOnly: { fontSize: 11, marginTop: 1 },
  scroll: { flex: 1 },
  content: { padding: 18, gap: 14 },
  label: { fontSize: 11, letterSpacing: 0.6, fontFamily: 'Inter_500Medium' },
  field: { gap: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 10, fontSize: 15, fontFamily: 'Inter_400Regular' },
  textarea: { minHeight: 90, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 38, borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 5 },
  segment: { flexDirection: 'row', gap: 8 },
  segmentButton: { flex: 1, minHeight: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  conflict: { borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: 'row', gap: 10 },
  conflictTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  conflictBody: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 18, marginTop: 2 },
  error: { fontSize: 13, fontFamily: 'Inter_500Medium' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  action: { flexDirection: 'row', minHeight: 42, paddingHorizontal: 14, borderWidth: 1, borderRadius: 12, alignItems: 'center', gap: 7 },
  scopeBox: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 9 },
  scopeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  scopeOption: { minHeight: 38, paddingHorizontal: 11, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  scopeDetail: { fontSize: 12, lineHeight: 17 },
});