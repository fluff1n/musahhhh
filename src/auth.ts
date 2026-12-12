import { SCOPES, SPOTIFY_CLIENT_ID, getRedirectUri } from './config'

// Login uses Authorization Code flow with PKCE: no client secret is ever needed.
// Tokens are kept in localStorage so the app stays logged in between visits.

const TOKEN_KEY = 'musahhhh.tokens'
const VERIFIER_KEY = 'musahhhh.pkce_verifier'
const STATE_KEY = 'musahhhh.pkce_state'

export interface StoredTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number // epoch ms
}

export class AuthError extends Error {}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach((b) => (binary += String.fromCharCode(b)))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomString(length: number): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes).slice(0, length)
}

export function getTokens(): StoredTokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY)
    return raw ? (JSON.parse(raw) as StoredTokens) : null
  } catch {
    return null
  }
}

function saveTokens(tokens: StoredTokens) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens))
}

export function clearTokens() {
  localStorage.removeItem(TOKEN_KEY)
}

export function isLoggedIn(): boolean {
  return getTokens() !== null
}

/** Sends the user to Spotify's login page. */
export async function startLogin(): Promise<void> {
  const verifier = randomString(96)
  const challengeBytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  )
  const challenge = base64UrlEncode(challengeBytes)
  const state = randomString(24)

  sessionStorage.setItem(VERIFIER_KEY, verifier)
  sessionStorage.setItem(STATE_KEY, state)

  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    response_type: 'code',
    redirect_uri: getRedirectUri(),
    scope: SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  })
  window.location.assign(`https://accounts.spotify.com/authorize?${params.toString()}`)
}

/**
 * If the page was opened from Spotify's login redirect (?code=...), trade the code
 * for tokens. Returns true when a login was completed, false when there was nothing to do.
 * Throws AuthError with a friendly message if the login failed.
 */
export async function completeLoginIfReturning(): Promise<boolean> {
  const url = new URL(window.location.href)
  const code = url.searchParams.get('code')
  const error = url.searchParams.get('error')
  if (!code && !error) return false

  // Remove the code from the address bar straight away.
  window.history.replaceState({}, document.title, url.pathname)

  if (error) {
    throw new AuthError(
      error === 'access_denied'
        ? 'Login was cancelled. Tap "Log in with Spotify" to try again.'
        : `Spotify login failed (${error}). Please try again.`,
    )
  }

  const savedState = sessionStorage.getItem(STATE_KEY)
  const verifier = sessionStorage.getItem(VERIFIER_KEY)
  sessionStorage.removeItem(STATE_KEY)
  sessionStorage.removeItem(VERIFIER_KEY)

  if (!verifier || url.searchParams.get('state') !== savedState) {
    throw new AuthError('Login could not be verified. Please tap "Log in with Spotify" again.')
  }

  const body = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    grant_type: 'authorization_code',
    code: code as string,
    redirect_uri: getRedirectUri(),
    code_verifier: verifier,
  })
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    throw new AuthError('Spotify would not finish the login. Please try again.')
  }
  const data = await res.json()
  saveTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  })
  return true
}

let refreshInFlight: Promise<string> | null = null

/** Returns a valid access token, refreshing it first if it is about to expire. */
export async function getAccessToken(): Promise<string> {
  const tokens = getTokens()
  if (!tokens) throw new AuthError('You are not logged in.')

  const SOON_MS = 60_000
  if (tokens.expiresAt - Date.now() > SOON_MS) return tokens.accessToken

  if (!refreshInFlight) {
    refreshInFlight = refreshTokens(tokens.refreshToken).finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

/** Refreshes the access token right now, even if it has not expired yet (used after a 401). */
export async function forceRefresh(): Promise<string> {
  const tokens = getTokens()
  if (!tokens) throw new AuthError('You are not logged in.')
  if (!refreshInFlight) {
    refreshInFlight = refreshTokens(tokens.refreshToken).finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

async function refreshTokens(refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    // 400/401 means Spotify rejected the refresh token (revoked or expired): ask for a fresh login.
    if (res.status === 400 || res.status === 401) {
      clearTokens()
      throw new AuthError('Your Spotify session ended. Please log in again.')
    }
    // Any other failure (Spotify hiccup, server error, rate limit) is temporary.
    // Keep the saved login so the app still opens next time.
    throw new Error('Spotify is busy right now. Please try again in a moment.')
  }
  const data = await res.json()
  const next: StoredTokens = {
    accessToken: data.access_token,
    // Spotify may or may not send a new refresh token; keep the old one if not.
    refreshToken: data.refresh_token ?? refreshToken,
    expiresAt: Date.now() + data.expires_in * 1000,
  }
  saveTokens(next)
  return next.accessToken
}
