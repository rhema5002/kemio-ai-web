import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearGoogleProfile,
  getFirebaseAuthErrorMessage,
  isFirebaseAuthConfigured,
  loadGoogleProfile,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeToFirebaseAuth,
} from '../lib/googleAuth';
import type { GoogleUserProfile } from '../types/kemio';

interface UseGoogleAuthOptions {
  onSignedIn?: (profile: GoogleUserProfile) => void;
}

export function useGoogleAuth(options: UseGoogleAuthOptions = {}) {
  const [profile, setProfile] = useState<GoogleUserProfile | null>(() => loadGoogleProfile());
  const [isBusy, setIsBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const isConfigured = isFirebaseAuthConfigured();
  const onSignedInRef = useRef(options.onSignedIn);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onSignedInRef.current = options.onSignedIn;
  }, [options.onSignedIn]);

  const setTimedNotice = useCallback((message: string, durationMs = 6000) => {
    setAuthNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setAuthNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isConfigured) return;
    return subscribeToFirebaseAuth((nextProfile) => {
      setProfile(nextProfile);
      if (nextProfile) {
        onSignedInRef.current?.(nextProfile);
      }
    });
  }, [isConfigured]);

  const signIn = useCallback(async () => {
    if (!isConfigured) {
      setTimedNotice(
        'Firebase Auth isn’t configured yet. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, and VITE_FIREBASE_APP_ID to enable Google sign-in — guest mode works normally.'
      );
      return;
    }

    setIsBusy(true);
    setAuthNotice(null);
    try {
      const nextProfile = await signInWithGoogleFirebase();
      setProfile(nextProfile);
      onSignedInRef.current?.(nextProfile);
    } catch (err) {
      const friendly = getFirebaseAuthErrorMessage(err);
      if (friendly) {
        setTimedNotice(friendly);
      }
    } finally {
      setIsBusy(false);
    }
  }, [isConfigured, setTimedNotice]);

  const signOut = useCallback(() => {
    void signOutFirebase()
      .catch(() => {
        clearGoogleProfile();
      })
      .finally(() => {
        setProfile(null);
        setAuthNotice(null);
      });
  }, []);

  const clearNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  return {
    profile,
    isConfigured,
    isBusy,
    authNotice,
    signIn,
    signOut,
    clearNotice,
  };
}
