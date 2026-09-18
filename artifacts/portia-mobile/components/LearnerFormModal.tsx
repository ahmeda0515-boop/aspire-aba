import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { type Learner } from '@workspace/api-client-react';
import { type LearnerInput, type TeamMember, api } from '@/lib/api';

type Props = {
  visible: boolean;
  onClose: () => void;
  onSubmit: (data: LearnerInput) => Promise<void>;
  /** When provided the form starts pre-filled (edit mode). */
  initialValues?: Learner;
};

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline,
  error,
  maxLength,
  colors,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  error?: string;
  maxLength?: number;
  colors: ReturnType<typeof useColors>;
}) {
  const atLimit = maxLength !== undefined && value.length >= maxLength;
  return (
    <View style={fs.fieldWrap}>
      <View style={fs.labelRow}>
        <Text style={[fs.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
          {label}
        </Text>
        {maxLength !== undefined && (
          <Text
            style={[
              fs.charCount,
              {
                color: atLimit ? colors.destructive : colors.mutedForeground,
                fontFamily: 'Inter_400Regular',
              },
            ]}
          >
            {value.length}/{maxLength}
          </Text>
        )}
      </View>
      <TextInput
        style={[
          fs.input,
          multiline && fs.inputMultiline,
          {
            backgroundColor: colors.muted,
            color: colors.foreground,
            borderColor: error ? colors.destructive : colors.border,
            fontFamily: 'Inter_400Regular',
          },
        ]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground}
        multiline={multiline}
        numberOfLines={multiline ? 3 : 1}
        textAlignVertical={multiline ? 'top' : 'center'}
        returnKeyType={multiline ? 'default' : 'next'}
        maxLength={maxLength}
      />
      {error ? (
        <Text style={[fs.errorText, { color: colors.destructive, fontFamily: 'Inter_400Regular' }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function memberDisplayName(m: TeamMember): string {
  const full = [m.firstName, m.lastName].filter(Boolean).join(' ');
  return full || m.email || m.id;
}

function TherapistPicker({
  members,
  loading,
  selectedId,
  onSelect,
  colors,
}: {
  members: TeamMember[];
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  colors: ReturnType<typeof useColors>;
}) {
  const [open, setOpen] = useState(false);
  const selected = members.find(m => m.id === selectedId);

  return (
    <View style={fs.fieldWrap}>
      <Text style={[fs.label, { color: colors.mutedForeground, fontFamily: 'Inter_500Medium' }]}>
        Assign Therapist (optional)
      </Text>

      <Pressable
        style={[
          fs.pickerTrigger,
          {
            backgroundColor: colors.muted,
            borderColor: colors.border,
          },
        ]}
        onPress={() => !loading && setOpen(o => !o)}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.mutedForeground} />
        ) : (
          <>
            <Text
              style={[
                fs.pickerTriggerText,
                {
                  color: selected ? colors.foreground : colors.mutedForeground,
                  fontFamily: 'Inter_400Regular',
                  flex: 1,
                },
              ]}
              numberOfLines={1}
            >
              {selected ? memberDisplayName(selected) : 'No therapist assigned'}
            </Text>
            <Feather
              name={open ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.mutedForeground}
            />
          </>
        )}
      </Pressable>

      {open && (
        <View
          style={[
            fs.dropdown,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          {/* None option */}
          <Pressable
            style={[
              fs.dropdownItem,
              !selectedId && { backgroundColor: colors.primary + '18' },
              { borderBottomColor: colors.border },
            ]}
            onPress={() => { onSelect(null); setOpen(false); }}
          >
            <Text
              style={[
                fs.dropdownItemText,
                {
                  color: !selectedId ? colors.primary : colors.mutedForeground,
                  fontFamily: !selectedId ? 'Inter_500Medium' : 'Inter_400Regular',
                },
              ]}
            >
              None
            </Text>
            {!selectedId && (
              <Feather name="check" size={14} color={colors.primary} />
            )}
          </Pressable>

          {members.map((m, idx) => {
            const isSelected = m.id === selectedId;
            const isLast = idx === members.length - 1;
            return (
              <Pressable
                key={m.id}
                style={[
                  fs.dropdownItem,
                  isSelected && { backgroundColor: colors.primary + '18' },
                  !isLast && { borderBottomColor: colors.border, borderBottomWidth: 1 },
                ]}
                onPress={() => { onSelect(m.id); setOpen(false); }}
              >
                <View style={fs.dropdownItemInner}>
                  <Text
                    style={[
                      fs.dropdownItemText,
                      {
                        color: isSelected ? colors.primary : colors.foreground,
                        fontFamily: isSelected ? 'Inter_500Medium' : 'Inter_400Regular',
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {memberDisplayName(m)}
                  </Text>
                  <Text
                    style={[fs.dropdownItemRole, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}
                  >
                    {m.role.toUpperCase()}
                  </Text>
                </View>
                {isSelected && (
                  <Feather name="check" size={14} color={colors.primary} />
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

export function LearnerFormModal({ visible, onClose, onSubmit, initialValues }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const isEdit = !!initialValues;

  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [notes, setNotes] = useState('');
  const [nameError, setNameError] = useState('');
  const [dobError, setDobError] = useState('');
  const [diagnosisError, setDiagnosisError] = useState('');
  const [notesError, setNotesError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const DIAGNOSIS_MAX = 200;
  const NOTES_MAX = 1000;

  // Therapist picker state (create mode only)
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [selectedTherapistId, setSelectedTherapistId] = useState<string | null>(null);

  // Reset / pre-fill when modal opens
  useEffect(() => {
    if (visible) {
      setName(initialValues?.name ?? '');
      setDob(initialValues?.dateOfBirth ?? '');
      setDiagnosis(initialValues?.diagnosis ?? '');
      setNotes(initialValues?.notes ?? '');
      setNameError('');
      setDobError('');
      setDiagnosisError('');
      setNotesError('');
      setSubmitting(false);
      setSelectedTherapistId(null);

      // Load team members for therapist picker (create mode only)
      if (!initialValues) {
        setLoadingTeam(true);
        api.team.list()
          .then(res => setTeamMembers(
            res.members.filter(member => member.status === 'active' && member.role === 'rbt'),
          ))
          .catch(() => setTeamMembers([]))
          .finally(() => setLoadingTeam(false));
      }
    }
  }, [visible, initialValues]);

  function validateDob(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return ''; // optional field
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return 'Use YYYY-MM-DD format (e.g. 2018-06-15)';
    }
    const [yearStr, monthStr, dayStr] = trimmed.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    const day = parseInt(dayStr, 10);
    // Strict calendar check: reconstruct and verify components match exactly.
    // new Date() auto-normalises out-of-range values (e.g. Feb 31 → Mar 3),
    // so we must confirm the round-trip gives the same year/month/day.
    const parsed = new Date(year, month - 1, day);
    if (
      parsed.getFullYear() !== year ||
      parsed.getMonth() !== month - 1 ||
      parsed.getDate() !== day
    ) {
      return 'Invalid date — check month and day values';
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (parsed > today) {
      return 'Date of birth cannot be in the future';
    }
    const thirtyYearsAgo = new Date(today);
    thirtyYearsAgo.setFullYear(today.getFullYear() - 30);
    if (parsed < thirtyYearsAgo) {
      return 'Date of birth seems too far in the past for an ABA learner';
    }
    return '';
  }

  async function handleSubmit() {
    let hasError = false;
    if (!name.trim()) {
      setNameError('Name is required');
      hasError = true;
    } else {
      setNameError('');
    }
    const dobValidationError = validateDob(dob);
    setDobError(dobValidationError);
    if (dobValidationError) hasError = true;

    if (diagnosis.length > DIAGNOSIS_MAX) {
      setDiagnosisError(`Diagnosis must be ${DIAGNOSIS_MAX} characters or fewer`);
      hasError = true;
    } else {
      setDiagnosisError('');
    }

    if (notes.length > NOTES_MAX) {
      setNotesError(`Notes must be ${NOTES_MAX} characters or fewer`);
      hasError = true;
    } else {
      setNotesError('');
    }

    if (hasError) return;
    setSubmitting(true);
    try {
      await onSubmit({
        name: name.trim(),
        dateOfBirth: dob.trim() || null,
        diagnosis: diagnosis.trim() || null,
        notes: notes.trim() || null,
        assignTherapistId: selectedTherapistId,
      });
      onClose();
    } catch {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[fs.sheet, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Handle bar */}
        <View style={[fs.handleBar, { backgroundColor: colors.border }]} />

        {/* Header */}
        <View style={[fs.header, { borderBottomColor: colors.border }]}>
          <Pressable style={fs.headerBtn} onPress={onClose} hitSlop={8}>
            <Text style={[fs.cancelText, { color: colors.primary, fontFamily: 'Inter_400Regular' }]}>
              Cancel
            </Text>
          </Pressable>
          <Text style={[fs.headerTitle, { color: colors.foreground, fontFamily: 'Inter_600SemiBold' }]}>
            {isEdit ? 'Edit Learner' : 'New Learner'}
          </Text>
          <Pressable
            style={[fs.headerBtn, fs.saveBtn, { backgroundColor: colors.primary }, submitting && { opacity: 0.6 }]}
            onPress={handleSubmit}
            disabled={submitting}
            hitSlop={8}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={[fs.saveText, { fontFamily: 'Inter_600SemiBold' }]}>
                {isEdit ? 'Save' : 'Add'}
              </Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          style={fs.body}
          contentContainerStyle={[fs.bodyContent, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Field
            label="Full Name *"
            value={name}
            onChangeText={v => { setName(v); if (v.trim()) setNameError(''); }}
            placeholder="e.g. Alex Johnson"
            error={nameError}
            colors={colors}
          />
          <Field
            label="Date of Birth"
            value={dob}
            onChangeText={v => { setDob(v); if (dobError) setDobError(''); }}
            placeholder="YYYY-MM-DD"
            error={dobError}
            colors={colors}
          />
          <Field
            label="Diagnosis"
            value={diagnosis}
            onChangeText={v => { setDiagnosis(v); if (diagnosisError) setDiagnosisError(''); }}
            placeholder="e.g. ASD Level 2"
            maxLength={DIAGNOSIS_MAX}
            error={diagnosisError}
            colors={colors}
          />
          <Field
            label="Notes"
            value={notes}
            onChangeText={v => { setNotes(v); if (notesError) setNotesError(''); }}
            placeholder="Any additional notes…"
            multiline
            maxLength={NOTES_MAX}
            error={notesError}
            colors={colors}
          />

          {/* Therapist picker — create mode only */}
          {!isEdit && (
            <TherapistPicker
              members={teamMembers}
              loading={loadingTeam}
              selectedId={selectedTherapistId}
              onSelect={setSelectedTherapistId}
              colors={colors}
            />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const fs = StyleSheet.create({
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
  headerBtn: { minWidth: 72 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17 },
  cancelText: { fontSize: 16 },
  saveBtn: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  saveText: { color: '#fff', fontSize: 15 },
  body: { flex: 1 },
  bodyContent: { padding: 20, gap: 20 },
  fieldWrap: { gap: 6 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  charCount: { fontSize: 11 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  inputMultiline: {
    minHeight: 90,
    paddingTop: 12,
  },
  errorText: { fontSize: 12 },
  pickerTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
    minHeight: 48,
  },
  pickerTriggerText: { fontSize: 16 },
  dropdown: {
    borderWidth: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  dropdownItemInner: { flex: 1 },
  dropdownItemText: { fontSize: 15 },
  dropdownItemRole: { fontSize: 11, marginTop: 1 },
});
