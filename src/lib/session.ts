// Client-side session helpers. Students stay logged in (localStorage) until they press logout.

export interface StudentSession {
  room: string;
  no: number;
  name: string;
}

const SESSION_KEY = "krusim_session";
const TOKEN_KEY = "krusim_token";
const ADMIN_KEY = "krusim_admin_token";

function safeGet(store: Storage | undefined, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function getStudentToken(): string | null {
  if (typeof window === "undefined") return null;
  return safeGet(window.localStorage, TOKEN_KEY);
}

export function getStudentSession(): StudentSession | null {
  if (typeof window === "undefined") return null;
  // Require a token: old sessions (pre-token) must log in once more.
  if (!getStudentToken()) return null;
  const raw = safeGet(window.localStorage, SESSION_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s && typeof s.room === "string" && typeof s.no === "number") return s;
  } catch {
    /* ignore */
  }
  return null;
}

export function saveStudentSession(session: StudentSession, token: string) {
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    window.localStorage.setItem(TOKEN_KEY, token);
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable (private mode) */
  }
}

export function clearStudentSession() {
  try {
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(TOKEN_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export function getAdminToken(): string | null {
  if (typeof window === "undefined") return null;
  return safeGet(window.sessionStorage, ADMIN_KEY);
}

export function saveAdminToken(token: string) {
  try {
    window.sessionStorage.setItem(ADMIN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearAdminToken() {
  try {
    window.sessionStorage.removeItem(ADMIN_KEY);
    window.sessionStorage.removeItem("krusim_admin");
  } catch {
    /* ignore */
  }
}
