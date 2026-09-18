/**
 * BlockingScreen
 *
 * Renders a full-screen blocking state for users who cannot access clinical
 * content. Shown when tenantState is anything other than 'active', or when
 * the user is a platform administrator with no tenant membership.
 *
 * Each state communicates clearly what the user needs to do without exposing
 * any clinical data.
 */

import React from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { SymbolView } from 'expo-symbols';
import { useColors } from '@/hooks/useColors';
import { type TenantState } from '@/lib/api';

interface BlockingScreenProps {
  /** The blocking state to display. Pass null/'active' to render nothing. */
  state: TenantState | 'platform_admin_only' | null;
  /** Called when the user taps "Sign out". */
  onSignOut: () => void;
  /** Called when the user taps "Try again" (where applicable). */
  onRetry?: () => void;
  /** Show a spinner in place of the icon (during invitation acceptance). */
  isResolving?: boolean;
}

interface StateConfig {
  icon: string;
  sfSymbol: string;
  title: string;
  body: string;
  showRetry: boolean;
}

function getConfig(state: NonNullable<BlockingScreenProps['state']>): StateConfig {
  switch (state) {
    case 'unattached':
      return {
        icon: 'mail',
        sfSymbol: 'envelope.badge',
        title: 'Waiting for your invitation',
        body:
          'Your account isn\'t linked to an organization yet. ' +
          'Ask your administrator to send you an invitation, then tap "Try again".',
        showRetry: true,
      };
    case 'pending':
      return {
        icon: 'clock',
        sfSymbol: 'clock.badge',
        title: 'Access pending approval',
        body:
          'Your membership request is being reviewed by your organization\'s administrator. ' +
          'You\'ll gain access once it is approved.',
        showRetry: true,
      };
    case 'deactivated':
      return {
        icon: 'user-x',
        sfSymbol: 'person.fill.xmark',
        title: 'Account deactivated',
        body:
          'Your access to this organization has been deactivated. ' +
          'Contact your administrator if you believe this is a mistake.',
        showRetry: false,
      };
    case 'org_suspended':
      return {
        icon: 'alert-triangle',
        sfSymbol: 'exclamationmark.triangle.fill',
        title: 'Organization suspended',
        body:
          'Your organization\'s account has been suspended. ' +
          'Please contact your organization\'s billing contact or support.',
        showRetry: false,
      };
    case 'platform_admin_only':
      return {
        icon: 'shield',
        sfSymbol: 'shield.fill',
        title: 'Platform administrator',
        body:
          'Your account has platform-admin privileges but is not assigned to a clinical organization. ' +
          'Use the web dashboard to manage organizations.',
        showRetry: false,
      };
    default:
      return {
        icon: 'alert-circle',
        sfSymbol: 'exclamationmark.circle',
        title: 'Access restricted',
        body: 'You don\'t have access to this application. Contact your administrator.',
        showRetry: false,
      };
  }
}

export function BlockingScreen({
  state,
  onSignOut,
  onRetry,
  isResolving = false,
}: BlockingScreenProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  if (!state || state === ('active' as string)) return null;

  const config = getConfig(state);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  return (
    <View
      style={[
        s.container,
        {
          backgroundColor: colors.background,
          paddingTop: topPad + 24,
          paddingBottom: bottomPad + 24,
        },
      ]}
    >
      <View style={s.content}>
        {/* Icon / spinner */}
        <View style={[s.iconWrap, { backgroundColor: colors.muted }]}>
          {isResolving ? (
            <ActivityIndicator color={colors.primary} size="large" />
          ) : Platform.OS === 'ios' ? (
            <SymbolView name={config.sfSymbol as any} tintColor={colors.mutedForeground} size={40} />
          ) : (
            <Feather name={config.icon as any} size={40} color={colors.mutedForeground} />
          )}
        </View>

        <Text
          style={[s.title, { color: colors.foreground, fontFamily: 'Inter_700Bold' }]}
        >
          {config.title}
        </Text>

        <Text
          style={[s.body, { color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }]}
        >
          {config.body}
        </Text>

        {/* Actions */}
        <View style={s.actions}>
          {config.showRetry && onRetry && !isResolving && (
            <Pressable
              style={({ pressed }) => [
                s.retryBtn,
                { backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1 },
              ]}
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Try again"
            >
              <Text style={[s.retryText, { fontFamily: 'Inter_600SemiBold' }]}>Try again</Text>
            </Pressable>
          )}

          <Pressable
            style={({ pressed }) => [
              s.signOutBtn,
              {
                backgroundColor: colors.destructive + '15',
                borderColor: colors.destructive + '30',
                opacity: pressed ? 0.72 : 1,
              },
            ]}
            onPress={onSignOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            {Platform.OS === 'ios' ? (
              <SymbolView name="arrow.right.square" size={18} tintColor={colors.destructive} />
            ) : (
              <Feather name="log-out" size={18} color={colors.destructive} />
            )}
            <Text
              style={[s.signOutText, { color: colors.destructive, fontFamily: 'Inter_600SemiBold' }]}
            >
              Sign out
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  content: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    gap: 16,
  },
  iconWrap: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  title: {
    fontSize: 22,
    textAlign: 'center',
    lineHeight: 30,
  },
  body: {
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 8,
  },
  actions: {
    width: '100%',
    gap: 12,
  },
  retryBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  retryText: {
    fontSize: 16,
    color: '#fff',
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 14,
  },
  signOutText: {
    fontSize: 16,
  },
});
