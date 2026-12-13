# FEATURES-ACCOUNT.md – Account, Auth & Multi-Device (F17)

> Accounts-only access: email/password login for accounts created by the
> administrator. No anonymous sessions, no self-registration. Multi-device sync
> via Supabase Auth + RLS.

---

## 1. Overview

| Aspect | Value |
|--------|-------|
| **Feature ID** | F17 |
| **Phase** | Pre-Launch (required before Friendly User Test) |
| **Dependencies** | None (foundational) |
| **Enables** | RLS, Storage security, Rate-Limiting, Shared Lists (later) |

### Goals

1. Only accounts created by the administrator can use the app
2. A family can share one account → same shopping list on all devices
3. Shopping list data lives in Supabase for multi-device access
4. `auth.uid()` drives Row-Level Security on user-owned tables
5. Anonymous sessions and open sign-up are disabled

---

## 2. Auth Model

### 2.1 Accounts-only

```
Administrator
    │
    ▼
Supabase Dashboard → Auth → Users → Add user / Invite
    │
    ▼
User opens app → middleware redirects to /login if no registered session
    │
    ▼
signInWithPassword(email, password)
    │
    ▼
Session restored → list, receipts, settings visible
```

Dashboard settings (required):
- **Allow anonymous sign-ins:** OFF
- **Allow new users to sign up:** OFF

### 2.2 Login Flow

```
Visitor (no session)
    │
    ▼
/{locale}/login  ──→  signInWithPassword(email, password)
    │                     │
    │                     ▼
    │                Session restored → redirect to `next` or /
    │
    └── Public only: /{locale}/privacy
```

There is no self-registration form and no "continue without account".
Password resets are done in the Supabase dashboard (no in-app reset UI).

### 2.3 Enforcement layers

1. **Supabase Auth settings** — anonymous sign-ins and sign-ups disabled
2. **Middleware** (`src/middleware.ts` + `src/lib/auth/route-gate.ts`) — redirect unauthenticated/anonymous visitors to `/login`
3. **Client gate** (`src/components/auth/auth-redirect.tsx`) — covers expired sessions and offline SW-cached launches
4. **API** (`requireAuth` in `src/lib/api/guards.ts`) — rejects `user.is_anonymous === true`
5. **RLS** — restrictive `deny_anonymous_users` policy on all `public` tables and `storage.objects` (`20261213120000_accounts_only_lockdown.sql`)

### 2.4 Session Persistence

- Supabase JS client handles session tokens (`localStorage` / cookies via `@supabase/ssr`)
- Session refresh via refresh token (auto)
- Logout clears the session; data remains in Supabase
- Stale anonymous cookies are cleared with `signOut({ scope: "local" })`

---

## 3. Adding users

1. Supabase Dashboard → Authentication → Users → **Add user** (tick auto-confirm) or **Invite**
2. Share email + temporary password with the person
3. They sign in at `/{locale}/login`

### Step 0 runbook (before first deploy of accounts-only)

1. Verify data ownership:
   ```sql
   select u.email, u.is_anonymous, count(l.list_id)
   from auth.users u
   left join shopping_lists l on l.user_id = u.id::text
   group by 1, 2
   order by 3 desc;
   ```
2. Disable anonymous sign-ins and new sign-ups in Auth settings
3. Prefer password min length ≥ 12; rotate `ADMIN_PASSWORD` in Vercel
4. After deploy + migration: `select count(*) from auth.users where is_anonymous;` then `delete from auth.users where is_anonymous;`

---

## 4. Multi-device

One registered account on multiple devices shares the same `auth.uid()` and therefore the same RLS-scoped lists, receipts, and settings. Realtime for `list_items` depends on the publication (see BACKLOG BL-91).

---

## 5. Code map

| Concern | Path |
|---------|------|
| Auth context | `src/lib/auth/auth-context.tsx` |
| Route gate | `src/lib/auth/route-gate.ts` |
| Middleware | `src/middleware.ts` |
| Client redirect | `src/components/auth/auth-redirect.tsx` |
| Login UI | `src/app/[locale]/login/page.tsx` |
| API auth | `src/lib/api/guards.ts` (`requireAuth`) |
| Migration | `supabase/migrations/20261213120000_accounts_only_lockdown.sql` |

---

## 6. Out of scope / deferred

- In-app password reset page
- Self-registration with admin approval queue
- Merging admin cookie into the registered account
- Per-user IndexedDB isolation
- Cleaning orphaned rows after anonymous user deletion
