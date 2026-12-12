import { AuthError, clearTokens, forceRefresh, getAccessToken } from './auth'

// Thin wrapper around the Spotify Web API.
// Only endpoints that are available to Development Mode apps are used here.
// Deliberately NOT used: recommendations, audio features, audio analysis,
// related artists, featured/category playlists, browse endpoints, 30-second previews.

const API = 'https://api.spotify.com/v1'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export interface Image {
  url: string
  width?: number | null
  height?: number | null
}

export interface Artist {
  id: string
  name: string
  uri: string
}

export interface Album {
  id: string
  name: string
  uri: string
  images: Image[]
  artists?: Artist[]
}

export interface Track {
  id: string
  name: string
  uri: string
  duration_ms: number
  artists: Artist[]
  album: Album
  is_playable?: boolean
  is_local?: boolean
}

export interface Playlist {
  id: string
  name: string
  uri: string
  description?: string | null
  images: Image[] | null
  owner?: { id: string; display_name?: string | null }
  tracks?: { total: number }
  items?: { total: number }
}

export interface Device {
  id: string | null
  name: string
  type: string
  is_active: boolean
  is_restricted: boolean
  volume_percent: number | null
}

export interface PlaybackState {
  is_playing: boolean
  progress_ms: number | null
  shuffle_state: boolean
  repeat_state: 'off' | 'track' | 'context'
  device: Device | null
  item: Track | null
  context: { type: string; uri: string } | null
}

export interface UserProfile {
  id: string
  display_name: string | null
  images: Image[]
}

/** Friendly message for any API error, used across the whole UI. */
export function friendlyMessage(err: unknown): string {
  if (err instanceof AuthError) return err.message
  if (err instanceof ApiError) {
    switch (err.status) {
      case 401:
        return 'Spotify needs you to log in again.'
      case 403:
        return "Spotify won't allow that for this account or app right now. Development Mode apps need a Premium account on the list of allowed users."
      case 404:
        return 'Spotify could not find that. It may have been removed.'
      case 429:
        return err.message
      default:
        if (err.status >= 500) return 'Spotify is having trouble right now. Please try again in a moment.'
        return err.message
    }
  }
  if (err instanceof TypeError) return "Can't reach Spotify. Check your internet connection and try again."
  return 'Something went wrong. Please try again.'
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; query?: Record<string, string | number | boolean | undefined> } = {},
  retried = false,
): Promise<T> {
  const url = new URL(path.startsWith('http') ? path : API + path)
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined) url.searchParams.set(k, String(v))
    }
  }

  const token = await getAccessToken()
  const res = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })

  if (res.status === 401 && !retried) {
    // Token was rejected: force a refresh once and try again.
    await forceRefresh()
    return request<T>(path, options, true)
  }
  if (res.status === 401) {
    clearTokens()
    throw new AuthError('Your Spotify session ended. Please log in again.')
  }
  if (res.status === 429) {
    const seconds = Number(res.headers.get('Retry-After')) || 30
    throw new ApiError(`Spotify asked us to slow down. Try again in about ${seconds} seconds.`, 429)
  }
  if (res.status === 204) return undefined as T

  if (!res.ok) {
    let detail = ''
    try {
      const data = await res.json()
      detail = data?.error?.message ?? ''
    } catch {
      /* no body */
    }
    throw new ApiError(detail || `Spotify returned an error (${res.status}).`, res.status)
  }

  const text = await res.text()
  return text ? (JSON.parse(text) as T) : (undefined as T)
}

// ---------- Profile ----------
export const getMe = () => request<UserProfile>('/me')

// ---------- Library & playlists ----------
export async function getAllLikedTracks(maxTracks = 500): Promise<Track[]> {
  const out: Track[] = []
  let offset = 0
  while (out.length < maxTracks) {
    const page = await request<{ items: { track: Track }[]; next: string | null }>('/me/tracks', {
      query: { limit: 50, offset },
    })
    out.push(...page.items.map((i) => i.track).filter((t) => t && t.uri))
    if (!page.next) break
    offset += 50
  }
  return out
}

export async function getMyPlaylists(limit = 50): Promise<Playlist[]> {
  const page = await request<{ items: (Playlist | null)[] }>('/me/playlists', { query: { limit } })
  return (page.items ?? []).filter((p): p is Playlist => !!p && !!p.id)
}

export async function getPlaylistTracks(playlistId: string, limit = 100): Promise<Track[]> {
  const page = await request<{ items: ({ item: Track | null; track?: Track | null } | null)[] }>(
    `/playlists/${playlistId}/items`,
    { query: { limit } },
  )
  return (page.items ?? [])
    .map((i) => i?.item ?? i?.track ?? null)
    .filter((t): t is Track => !!t && !!t.uri && !t.is_local)
}

export const getPlaylist = (id: string) => request<Playlist>(`/playlists/${id}`)

export async function getRecentlyPlayed(limit = 20): Promise<{ track: Track; context: { type: string; uri: string } | null }[]> {
  const page = await request<{ items: { track: Track; context: { type: string; uri: string } | null }[] }>(
    '/me/player/recently-played',
    { query: { limit } },
  )
  return (page.items ?? []).filter((i) => i.track?.uri)
}

export async function getTopTracks(limit = 50): Promise<Track[]> {
  const page = await request<{ items: Track[] }>('/me/top/tracks', {
    query: { limit, time_range: 'medium_term' },
  })
  return (page.items ?? []).filter((t) => t.uri)
}

/** Search tracks. Spotify caps search results at 10 per call in Development Mode. */
export async function searchTracks(q: string, limit = 10): Promise<Track[]> {
  const page = await request<{ tracks: { items: (Track | null)[] } }>('/search', {
    query: { q, type: 'track', limit: Math.min(limit, 10) },
  })
  return (page.tracks?.items ?? []).filter((t): t is Track => !!t && !!t.uri)
}

export async function searchAll(q: string) {
  const page = await request<{
    tracks?: { items: (Track | null)[] }
    playlists?: { items: (Playlist | null)[] }
  }>('/search', { query: { q, type: 'track,playlist', limit: 10 } })
  return {
    tracks: (page.tracks?.items ?? []).filter((t): t is Track => !!t && !!t.uri),
    playlists: (page.playlists?.items ?? []).filter((p): p is Playlist => !!p && !!p.id),
  }
}

// Liked-state helpers. The library endpoints replace the old /me/tracks PUT/DELETE.
export const saveTracks = (uris: string[]) =>
  request<void>('/me/library', { method: 'PUT', query: { uris: uris.join(',') } })
export const removeTracks = (uris: string[]) =>
  request<void>('/me/library', { method: 'DELETE', query: { uris: uris.join(',') } })

// Creating a playlist: POST /me/playlists (the old /users/{id}/playlists is removed).
export async function createPlaylist(name: string, description: string): Promise<Playlist> {
  return request<Playlist>('/me/playlists', {
    method: 'POST',
    body: { name, description, public: false },
  })
}

export async function addTracksToPlaylist(playlistId: string, uris: string[]): Promise<void> {
  for (let i = 0; i < uris.length; i += 100) {
    await request<void>(`/playlists/${playlistId}/items`, {
      method: 'POST',
      body: { uris: uris.slice(i, i + 100) },
    })
  }
}

/** Replaces everything in a playlist with these tracks (up to 100). */
export async function replacePlaylistItems(playlistId: string, uris: string[]): Promise<void> {
  await request<void>(`/playlists/${playlistId}/items`, {
    method: 'PUT',
    body: { uris: uris.slice(0, 100) },
  })
}

// ---------- Playback ----------
export const getPlayerState = () => request<PlaybackState | null>('/me/player')
export const getDevices = async () => (await request<{ devices: Device[] }>('/me/player/devices')).devices ?? []
export const getQueue = () => request<{ currently_playing: Track | null; queue: Track[] }>('/me/player/queue')

export const transferPlayback = (deviceId: string, play = true) =>
  request<void>('/me/player', { method: 'PUT', body: { device_ids: [deviceId], play } })

export interface PlayTarget {
  deviceId?: string | null
  contextUri?: string
  uris?: string[]
  offsetUri?: string
}

export function startPlayback(target: PlayTarget) {
  const body: Record<string, unknown> = {}
  if (target.contextUri) body.context_uri = target.contextUri
  if (target.uris) body.uris = target.uris
  if (target.offsetUri) body.offset = { uri: target.offsetUri }
  return request<void>('/me/player/play', {
    method: 'PUT',
    query: { device_id: target.deviceId ?? undefined },
    body: Object.keys(body).length ? body : undefined,
  })
}

export const pausePlayback = (deviceId?: string | null) =>
  request<void>('/me/player/pause', { method: 'PUT', query: { device_id: deviceId ?? undefined } })
export const resumePlayback = (deviceId?: string | null) =>
  request<void>('/me/player/play', { method: 'PUT', query: { device_id: deviceId ?? undefined } })
export const skipNext = () => request<void>('/me/player/next', { method: 'POST' })
export const skipPrevious = () => request<void>('/me/player/previous', { method: 'POST' })
export const seekTo = (positionMs: number) =>
  request<void>('/me/player/seek', { method: 'PUT', query: { position_ms: Math.round(positionMs) } })
export const setShuffle = (state: boolean) =>
  request<void>('/me/player/shuffle', { method: 'PUT', query: { state } })
export const setRepeat = (state: 'off' | 'track' | 'context') =>
  request<void>('/me/player/repeat', { method: 'PUT', query: { state } })
export const setVolume = (percent: number) =>
  request<void>('/me/player/volume', { method: 'PUT', query: { volume_percent: Math.round(percent) } })
