import React, { useState, useEffect, useCallback } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  KeyboardAvoidingView,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSignIn, useSSO } from '@clerk/expo';
import * as WebBrowser from 'expo-web-browser';
import * as AuthSession from 'expo-auth-session';
import { useRouter } from 'expo-router';

// Required for OAuth flows on Android.
WebBrowser.maybeCompleteAuthSession();

function useWarmUpBrowser() {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void WebBrowser.warmUpAsync();
    return () => {
      void WebBrowser.coolDownAsync();
    };
  }, []);
}

export default function LoginScreen() {
  useWarmUpBrowser();

  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { signIn, fetchStatus } = useSignIn();
  const { startSSOFlow } = useSSO();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  function navigateHome() {
    router.replace('/(tabs)');
  }

  /** Email + password sign-in (Clerk v6 SignInFuture API) */
  async function handleEmailSignIn() {
    if (!signIn || !email || !password) return;
    setErrorMsg(null);

    // Step 1: submit credentials
    const { error: pwError } = await signIn.password({ emailAddress: email, password });
    if (pwError) {
      setErrorMsg(pwError.message ?? 'Sign-in failed. Check your email and password.');
      return;
    }

    // Step 2: status is 'complete' — finalize to activate the session
    const { error: finalizeError } = await signIn.finalize();
    if (finalizeError) {
      setErrorMsg(finalizeError.message ?? 'Session activation failed. Please try again.');
      return;
    }

    navigateHome();
  }

  /** Google OAuth sign-in */
  const handleGoogleSignIn = useCallback(async () => {
    setGoogleLoading(true);
    setErrorMsg(null);
    try {
      const { createdSessionId, setActive: ssoSetActive } = await startSSOFlow({
        strategy: 'oauth_google',
        redirectUrl: AuthSession.makeRedirectUri(),
      });

      if (createdSessionId && ssoSetActive) {
        await ssoSetActive({ session: createdSessionId });
        navigateHome();
      }
    } catch (err: any) {
      setErrorMsg(err?.errors?.[0]?.message ?? err?.message ?? 'Google sign-in failed. Please try again.');
    } finally {
      setGoogleLoading(false);
    }
  }, [startSSOFlow]);

  const isSubmitting = fetchStatus === 'fetching';

  return (
    <View style={[s.container, { paddingTop: topPad, paddingBottom: bottomPad + 24 }]}>
      <View style={s.glow} />

      <View style={s.content}>
        {/* Logo mark */}
        <View style={s.logoMark}>
          <Text style={s.logoA}>A</Text>
        </View>
        <View style={s.wordmarkRow}>
          <Text style={s.wordmark}>Aspire </Text>
          <Text style={[s.wordmark, s.wordmarkAccent]}>Pro</Text>
        </View>
        <Text style={s.tagline}>ABA therapy, anywhere.</Text>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
          {errorMsg ? <Text style={s.errorText}>{errorMsg}</Text> : null}

          <TextInput
            style={s.input}
            placeholder="Email address"
            placeholderTextColor="#64748b"
            autoCapitalize="none"
            keyboardType="email-address"
            autoCorrect={false}
            value={email}
            onChangeText={setEmail}
          />
          <TextInput
            style={s.input}
            placeholder="Password"
            placeholderTextColor="#64748b"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          <Pressable
            style={({ pressed }) => [
              s.signInButton,
              pressed && s.signInButtonPressed,
              (isSubmitting || !email || !password) && s.signInButtonDisabled,
            ]}
            onPress={handleEmailSignIn}
            disabled={isSubmitting || !email || !password}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#ffffff" size="small" />
            ) : (
              <Text style={s.signInButtonText}>Sign in</Text>
            )}
          </Pressable>

          <View style={s.dividerRow}>
            <View style={s.dividerLine} />
            <Text style={s.dividerText}>or</Text>
            <View style={s.dividerLine} />
          </View>

          <Pressable
            style={({ pressed }) => [
              s.googleButton,
              pressed && s.signInButtonPressed,
              googleLoading && s.signInButtonDisabled,
            ]}
            onPress={handleGoogleSignIn}
            disabled={googleLoading}
          >
            {googleLoading ? (
              <ActivityIndicator color="#1c6ef2" size="small" />
            ) : (
              <Text style={s.googleButtonText}>Continue with Google</Text>
            )}
          </Pressable>

          <Text style={s.footerText}>For authorized Aspire Pro clinicians only.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#040b1a',
    paddingHorizontal: 28,
    justifyContent: 'space-between',
  },
  glow: {
    position: 'absolute',
    top: -100,
    left: '50%',
    marginLeft: -160,
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: '#1c6ef2',
    opacity: 0.10,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
  logoMark: {
    width: 72,
    height: 72,
    borderRadius: 20,
    backgroundColor: '#1c6ef2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    shadowColor: '#1c6ef2',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  logoA: {
    fontSize: 36,
    fontFamily: 'Inter_700Bold',
    color: '#ffffff',
  },
  wordmarkRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  wordmark: {
    fontSize: 38,
    fontFamily: 'Inter_700Bold',
    color: '#ffffff',
    letterSpacing: -1,
  },
  wordmarkAccent: { color: '#1c6ef2' },
  tagline: {
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    color: '#97a3b4',
    textAlign: 'center',
  },
  form: {
    gap: 12,
    paddingBottom: 8,
  },
  errorText: {
    color: '#ef4444',
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    textAlign: 'center',
  },
  input: {
    backgroundColor: '#0f1729',
    borderWidth: 1,
    borderColor: '#1e2d4a',
    borderRadius: 14,
    height: 52,
    paddingHorizontal: 16,
    color: '#ffffff',
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
  },
  signInButton: {
    backgroundColor: '#1c6ef2',
    borderRadius: 14,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1c6ef2',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  signInButtonPressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  signInButtonDisabled: { opacity: 0.5 },
  signInButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#1e2d4a',
  },
  dividerText: {
    color: '#64748b',
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
  },
  googleButton: {
    backgroundColor: '#0f1729',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e2d4a',
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontFamily: 'Inter_500Medium',
  },
  footerText: {
    fontSize: 12,
    color: '#65758b',
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    marginTop: 4,
  },
});
