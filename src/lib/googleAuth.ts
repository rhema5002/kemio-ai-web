import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
  type User,
} from 'firebase/auth';
import type { GoogleUserProfile } from '../types/kemio';

const GOOGLE_PROFILE_STORAGE_KEY = 'kemio.googleProfile.v1';

/**
 * Standard Firebase web config.
 * Populate via VITE_FIREBASE_* environment variables (recommended),
 * or paste your project values directly in the fallbacks below.
 */
const firebaseConfig: FirebaseOptions = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
};

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

export function isFirebaseAuthConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

export function getFirebaseAuth(): Auth | null {
  if (!isFirebaseAuthConfigured()) return null;
  if (cachedAuth) return cachedAuth;

  try {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    cachedAuth = getAuth(cachedApp);
    return cachedAuth;
  } catch {
    return null;
  }
}

function sanitizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function mapFirebaseUserToProfile(user: User): GoogleUserProfile {
  const email = (user.email ?? '').trim();
  const displayName = (user.displayName ?? '').trim();
  const name = displayName || (email ? email.split('@')[0] : 'Google user');
  const givenName = name.split(/\s+/)[0] || undefined;

  return {
    name,
    givenName,
    email,
    picture: sanitizeImageUrl(user.photoURL),
    sub: user.uid,
    signedInAt: Date.now(),
  };
}

export async function signInWithGoogleFirebase(): Promise<GoogleUserProfile> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('FIREBASE_NOT_CONFIGURED');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  const profile = mapFirebaseUserToProfile(result.user);
  saveGoogleProfile(profile);
  return profile;
}

export async function signOutFirebase(): Promise<void> {
  const auth = getFirebaseAuth();
  if (auth) {
    await firebaseSignOut(auth);
  }
  clearGoogleProfile();
}

export function subscribeToFirebaseAuth(
  onUser: (profile: GoogleUserProfile | null) => void
): () => void {
  const auth = getFirebaseAuth();
  if (!auth) return () => {};
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      const profile = mapFirebaseUserToProfile(user);
      saveGoogleProfile(profile);
      onUser(profile);
    } else {
      clearGoogleProfile();
      onUser(null);
    }
  });
}

export function getFirebaseAuthErrorMessage(err: unknown): string | null {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (msg === 'FIREBASE_NOT_CONFIGURED') {
    return 'Firebase Auth isn’t configured yet. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, and VITE_FIREBASE_APP_ID to enable Google sign-in — guest mode works normally.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }
  if (code === 'auth/popup-blocked') {
    return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain isn’t authorized in your Firebase Authentication settings yet.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error during sign-in. Check your connection and try again.';
  }
  return 'Could not complete Google sign-in. You can continue as a guest.';
}

export function loadGoogleProfile(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(GOOGLE_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleUserProfile>;
    if (typeof parsed.name !== 'string' || !parsed.name.trim()) return null;
    if (typeof parsed.email !== 'string') return null;
    return {
      name: parsed.name.trim(),
      givenName:
        typeof parsed.givenName === 'string' && parsed.givenName.trim()
          ? parsed.givenName.trim()
          : parsed.name.trim().split(/\s+/)[0],
      email: parsed.email.trim(),
      picture: sanitizeImageUrl(parsed.picture),
      sub: typeof parsed.sub === 'string' ? parsed.sub : undefined,
      signedInAt:
        typeof parsed.signedInAt === 'number' && Number.isFinite(parsed.signedInAt)
          ? parsed.signedInAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveGoogleProfile(profile: GoogleUserProfile): void {
  try {
    localStorage.setItem(GOOGLE_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota errors
  }
}

export function clearGoogleProfile(): void {
  try {
    localStorage.removeItem(GOOGLE_PROFILE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getPreferredFirstName(
  customUserName?: string,
  profile?: GoogleUserProfile | null
): string {
  const custom = typeof customUserName === 'string' ? customUserName.trim() : '';
  if (custom) {
    return custom.split(/\s+/)[0];
  }
  const given = profile?.givenName?.trim();
  if (given) return given;
  const full = profile?.name?.trim();
  if (full) return full.split(/\s+/)[0];
  return '';
}
