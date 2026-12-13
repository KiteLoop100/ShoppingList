"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { createClientIfConfigured } from "@/lib/supabase/client";
import { migrateLocalDataToSupabase } from "@/lib/auth/auth-helpers";
import { looksLikeRegisteredAccountUser } from "@/lib/auth/session-guards";
import { resetActiveListCache } from "@/lib/list/active-list";
import type { User, Session } from "@supabase/supabase-js";
import { log } from "@/lib/utils/logger";

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

let cachedUserId: string | null = null;

export function getCurrentUserId(): string {
  if (cachedUserId) return cachedUserId;
  if (typeof window === "undefined") return "anonymous";
  return cachedUserId ?? "anonymous";
}

function applySession(session: Session | null): {
  session: Session | null;
  user: User | null;
} {
  const user = session?.user ?? null;
  if (user && looksLikeRegisteredAccountUser(user)) {
    cachedUserId = user.id;
    return { session, user };
  }
  cachedUserId = null;
  return { session: null, user: null };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const initRef = useRef(false);

  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;

    const supabase = createClientIfConfigured();
    if (!supabase) {
      setLoading(false);
      return;
    }

    const clearStaleAnonymous = async (existing: Session) => {
      if (looksLikeRegisteredAccountUser(existing.user)) return existing;
      log.warn("[Auth] Clearing stale anonymous session");
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch (e) {
        log.error("[Auth] local signOut of anonymous session failed:", e);
      }
      return null;
    };

    supabase.auth
      .getSession()
      .then(async ({ data: { session: existing } }) => {
        let next = existing;
        if (next?.user) {
          next = await clearStaleAnonymous(next);
        }
        const applied = applySession(next);
        setSession(applied.session);
        setUser(applied.user);
        if (applied.user) {
          migrateLocalDataToSupabase(applied.user.id).catch((e) => {
            log.warn("[Auth] migrateLocalDataToSupabase failed:", e);
          });
        }
        setLoading(false);
      })
      .catch((err) => {
        log.error("[Auth] getSession failed:", err);
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (newSession?.user && !looksLikeRegisteredAccountUser(newSession.user)) {
        void supabase.auth.signOut({ scope: "local" }).catch((e) => {
          log.error("[Auth] local signOut on auth change failed:", e);
        });
        setSession(null);
        setUser(null);
        cachedUserId = null;
        return;
      }
      const applied = applySession(newSession);
      setSession(applied.session);
      setUser(applied.user);
    });

    const syncSessionFromClient = () => {
      supabase.auth
        .getSession()
        .then(async ({ data: { session: s } }) => {
          let next = s;
          if (next?.user && !looksLikeRegisteredAccountUser(next.user)) {
            next = await clearStaleAnonymous(next);
          }
          const applied = applySession(next);
          setSession(applied.session);
          setUser(applied.user);
        })
        .catch((err) => {
          log.error("[Auth] getSession (sync) failed:", err);
        });
    };

    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) syncSessionFromClient();
    };
    window.addEventListener("pageshow", onPageShow);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const supabase = createClientIfConfigured();
    if (!supabase) return { error: "Supabase not configured" };
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  }, []);

  const signOut = useCallback(async () => {
    const supabase = createClientIfConfigured();
    if (!supabase) return;
    resetActiveListCache();
    try {
      await supabase.auth.signOut();
    } catch (e) {
      log.error("[Auth] signOut failed:", e);
    }
    setSession(null);
    setUser(null);
    cachedUserId = null;
  }, []);

  const value = useMemo(
    () => ({
      user,
      session,
      loading,
      signIn,
      signOut,
    }),
    [user, session, loading, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
