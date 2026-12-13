import "react-native-url-polyfill/auto";
import { AuthClient, AuthRetryableFetchError, isAuthRetryableFetchError } from "@supabase/auth-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { withRequestDeadline } from "../state/request-deadline.ts";
import { AccountSession } from "./account-session.ts";
import { requestAccountDeletion } from "./account-deletion.ts";
import type { AuthenticatedClientConfig } from "./config.ts";
import { unregisterPushInstallation } from "../push/device";
import { clearAppCache } from "../settings/cache-management.ts";

const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const secureStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key, secureOptions),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value, secureOptions),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key, secureOptions),
};

export function createSupabaseAccount(config: AuthenticatedClientConfig) {
  const web = Platform.OS === "web";
  const project = new URL(config.supabaseUrl);
  const storageKey = `companion-auth-${project.host.replace(/[^\w.-]/g, "-")}`;
  const options = {
    url: new URL("/auth/v1", project).toString(),
    headers: { apikey: config.publishableKey },
    detectSessionInUrl: false,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => withRequestDeadline(
      signal => fetch(input, { ...init, signal }), undefined, init?.signal ?? undefined,
    ),
  };
  const auth = new AuthClient({
    ...options,
    storageKey,
    storage: web ? undefined : secureStorage,
    persistSession: true,
    autoRefreshToken: web,
  });
  // Some Supabase projects return a session from signUp. Keep that session out of
  // the login client's storage and cross-tab events, even when confirmation is off.
  const emailAuth = () => new AuthClient({
    ...options,
    storageKey: `${storageKey}-email`,
    persistSession: false,
    autoRefreshToken: false,
    skipAutoInitialize: true,
  });
  const birthKey = (userId: string) => `${storageKey}-pending-birth.${userId}`;
  const stageBirthDate = async (userId: string, date: string) => {
    const key = birthKey(userId);
    if (web) window.sessionStorage.setItem(key, date);
    else await secureStorage.setItem(key, date);
  };
  const session = new AccountSession({
    onAuthStateChange: listener => auth.onAuthStateChange(listener),
    getSession: () => auth.getSession(),
    refreshSession: () => auth.refreshSession(),
    signInWithPassword: credentials => auth.signInWithPassword(credentials),
    reauthenticate: credentials => emailAuth().signInWithPassword(credentials),
    closeAccount: (accessToken, signal) => requestAccountDeletion(config.baseUrl, accessToken, signal),
    clearAccountCache: () => clearAppCache(),
    signUp: async ({ birthDate, ...credentials }) => {
      const { data: { user }, error } = await emailAuth().signUp(credentials);
      if (!error && birthDate && user && user.identities?.length !== 0) {
        await stageBirthDate(user.id, birthDate).catch(() => undefined);
      }
      return { data: { user }, error };
    },
    pendingBirthDate: async userId => web ? window.sessionStorage.getItem(birthKey(userId)) : secureStorage.getItem(birthKey(userId)),
    clearPendingBirthDate: async userId => {
      if (web) window.sessionStorage.removeItem(birthKey(userId));
      else await secureStorage.removeItem(birthKey(userId));
    },
    beforeSignOut: accessToken => unregisterPushInstallation(config.baseUrl, accessToken),
    resetPasswordForEmail: email => emailAuth().resetPasswordForEmail(email),
    verifyRecoveryOtp: (email, token) => emailAuth().verifyOtp({ email, token, type: "recovery" }),
    updateUser: async (attributes, accessToken, signal) => {
      // AuthClient.updateUser reads mutable session storage again and saves the
      // result. Use the same Auth endpoint with the caller's captured session.
      const response = await fetch(new URL("/auth/v1/user", project).toString(), {
        method: "PUT",
        redirect: "error",
        signal,
        headers: {
          ...options.headers,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "X-Supabase-Api-Version": "2024-01-01",
        },
        body: JSON.stringify(attributes),
      }).catch(() => { throw new AuthRetryableFetchError("Authentication service unavailable", 0); });
      if ([502, 503, 504].includes(response.status)) {
        throw new AuthRetryableFetchError("Authentication service unavailable", response.status);
      }
      const value = await response.json().catch(() => undefined);
      if (!response.ok) {
        return { data: { user: null }, error: {
          status: response.status,
          code: value?.code ?? value?.error_code,
          message: value?.msg ?? value?.message,
        } };
      }
      const payload = value?.user ?? value;
      const user = typeof payload?.id === "string" ? { id: payload.id } : null;
      return { data: { user }, error: null };
    },
    signOut: options => auth.signOut(options),
  }, isAuthRetryableFetchError);

  function observe() {
    const stop = session.observe();
    if (web) return stop;
    const updateRefresh = (state: string) => {
      if (state === "active") void auth.startAutoRefresh();
      else void auth.stopAutoRefresh();
    };
    if (AppState.currentState) updateRefresh(AppState.currentState);
    const subscription = AppState.addEventListener("change", updateRefresh);
    return () => {
      stop();
      subscription.remove();
      void auth.stopAutoRefresh();
    };
  }

  return {
    session,
    observe,
    signUp: (email: string, password: string, birthDate: string) => session.signUp(email, password, birthDate),
    resetPasswordForEmail: (email: string) => session.resetPasswordForEmail(email),
    completePasswordRecovery: (email: string, token: string, password: string) => session.completePasswordRecovery(email, token, password),
    updatePassword: (password: string) => session.updatePassword(password),
  };
}
