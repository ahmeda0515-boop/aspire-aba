import React, { useEffect } from 'react';
import { ActivityIndicator, View, StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { setBaseUrl } from '@workspace/api-client-react';
import { ClerkProvider, ClerkLoaded, useAuth } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { AuthProvider, useAuth as useAppAuth } from '@/contexts/AuthContext';
import { BlockingScreen } from '@/components/BlockingScreen';
import { OfflineSyncProvider } from '@/contexts/OfflineSyncContext';
import { setAuthTokenGetter } from '@workspace/api-client-react';
import { setMobileAuthTokenGetter } from '@/lib/api';

// Configure the API base URL before any component renders.
const domain = process.env.EXPO_PUBLIC_DOMAIN;
if (domain) setBaseUrl(`https://${domain}`);

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY!;
const proxyUrl = process.env.EXPO_PUBLIC_CLERK_PROXY_URL || undefined;

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

/** Wire both API clients with the Clerk token before any provider makes requests. */
function RootTokenSetter() {
  const { getToken } = useAuth();
  useEffect(() => {
    setAuthTokenGetter(() => getToken());
    setMobileAuthTokenGetter(() => getToken());
  }, [getToken]);
  return null;
}

function RootLayoutNav() {
  const { isSignedIn, isLoaded } = useAuth();
  const { tenantState, platformAdminOnly, isLoading, logout, refetchMe } = useAppAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded) return;
    const inLoginScreen = segments[0] === 'login';
    if (!isSignedIn && !inLoginScreen) {
      router.replace('/login');
    } else if (isSignedIn && inLoginScreen) {
      router.replace('/(tabs)');
    }
  }, [isSignedIn, isLoaded, segments]);

  if (!isLoaded || isLoading) {
    return (
      <View style={rootStyles.loading}>
        <ActivityIndicator color="#1c6ef2" size="large" />
      </View>
    );
  }

  // Show blocking screen for non-active states once we have a resolved tenantState.
  // Platform-admin-only users also get a blocking screen.
  if (isSignedIn && tenantState !== null && tenantState !== 'active') {
    const screenState = platformAdminOnly ? 'platform_admin_only' : tenantState;
    const isResolving = tenantState === 'unattached' && isLoading;
    return (
      <BlockingScreen
        state={screenState}
        onSignOut={logout}
        onRetry={refetchMe}
        isResolving={isResolving}
      />
    );
  }

  return (
    <Stack>
      <Stack.Screen name="login" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="learner/[id]"
        options={{ headerShown: false, animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="new-note"
        options={{ presentation: 'modal', headerShown: false }}
      />
    </Stack>
  );
}

const rootStyles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#040b1a', alignItems: 'center', justifyContent: 'center' },
});

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      tokenCache={tokenCache}
      proxyUrl={proxyUrl}
    >
      <ClerkLoaded>
        <SafeAreaProvider>
          <ErrorBoundary>
            <QueryClientProvider client={queryClient}>
              <RootTokenSetter />
              <AuthProvider>
                <OfflineSyncProvider>
                  <GestureHandlerRootView style={{ flex: 1 }}>
                    <KeyboardProvider>
                      <RootLayoutNav />
                    </KeyboardProvider>
                  </GestureHandlerRootView>
                </OfflineSyncProvider>
              </AuthProvider>
            </QueryClientProvider>
          </ErrorBoundary>
        </SafeAreaProvider>
      </ClerkLoaded>
    </ClerkProvider>
  );
}
