import * as api from './spotify'
import { ApiError } from './spotify'

// "My Top Songs" playlist: copies your most played songs (last ~6 months) into a playlist
// you own, and keeps it up to date. The app runs in the browser with no server, so it
// updates when you open the app (at most once a day) or when you tap "Update now".

const PLAYLIST_ID_KEY = 'musahhhh.topSongsPlaylistId'
const UPDATED_AT_KEY = 'musahhhh.topSongsUpdatedAt'
const PLAYLIST_NAME = 'My Top Songs'
const TOP_COUNT = 50
const ONE_DAY_MS = 24 * 60 * 60 * 1000

export interface TopSongsResult {
  playlistId: string
  count: number
  updatedAt: number
}

export function getTopSongsStatus(): { updatedAt: number | null; playlistId: string | null } {
  const at = Number(localStorage.getItem(UPDATED_AT_KEY))
  return {
    updatedAt: at > 0 ? at : null,
    playlistId: localStorage.getItem(PLAYLIST_ID_KEY),
  }
}

/** True when the playlist has not been refreshed in the last 24 hours. */
export function topSongsAreDue(): boolean {
  const { updatedAt } = getTopSongsStatus()
  return updatedAt === null || Date.now() - updatedAt > ONE_DAY_MS
}

/** Refreshes "My Top Songs" with your current top tracks. Creates the playlist the first time. */
export async function updateTopSongs(): Promise<TopSongsResult> {
  const tops = await api.getTopTracks(TOP_COUNT)
  const uris = [...new Set(tops.map((t) => t.uri))]
  if (uris.length === 0) {
    throw new Error('Spotify has no top songs for this account yet. Play a few songs, then try again.')
  }

  let playlistId = localStorage.getItem(PLAYLIST_ID_KEY)

  if (playlistId) {
    try {
      await api.replacePlaylistItems(playlistId, uris)
    } catch (err) {
      // The playlist was deleted: make a new one below.
      if (err instanceof ApiError && err.status === 404) playlistId = null
      else throw err
    }
  }

  if (!playlistId) {
    const created = await api.createPlaylist(PLAYLIST_NAME, 'Your most played songs. Updated automatically by Musahhhh.')
    playlistId = created.id
    localStorage.setItem(PLAYLIST_ID_KEY, playlistId)
    await api.addTracksToPlaylist(playlistId, uris)
  }

  const updatedAt = Date.now()
  localStorage.setItem(UPDATED_AT_KEY, String(updatedAt))
  return { playlistId, count: uris.length, updatedAt }
}
