import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './styles.css'
import { APP_NAME, getRedirectUri } from './config'
import { AuthError, clearTokens, completeLoginIfReturning, isLoggedIn, startLogin } from './auth'
import * as api from './spotify'
import { ApiError, friendlyMessage, type Device, type Image, type PlaybackState, type Playlist, type Track } from './spotify'
import { buildMix, type MixResult } from './mix'
import { createBrowserPlayer, isIOS } from './playback'
import { getTopSongsStatus, updateTopSongs } from './topSongs'

type Route =
  | { name: 'home' }
  | { name: 'library' }
  | { name: 'liked' }
  | { name: 'search' }
  | { name: 'you' }
  | { name: 'playlist'; id: string; title: string }

type HomeFilter = 'all' | 'playlists' | 'recent'

const REPEAT_ORDER: ('off' | 'context' | 'track')[] = ['off', 'context', 'track']

function greeting(): string {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

function pickImage(images: Image[] | null | undefined, size: 'big' | 'small' = 'big'): string | null {
  if (!images || images.length === 0) return null
  return (size === 'big' ? images[0] : images[images.length - 1]).url
}

function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  const s = String(total % 60).padStart(2, '0')
  return `${m}:${s}`
}

function artistLine(track: Track | null | undefined): string {
  return track?.artists?.map((a) => a.name).join(', ') ?? ''
}

/** Average colour of an album cover, used for the ambient glow behind Now Playing. */
function useAlbumColor(src: string | null): string {
  const [color, setColor] = useState('rgba(224, 40, 60, 0.35)')
  useEffect(() => {
    if (!src) return
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 16
        canvas.height = 16
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.drawImage(img, 0, 0, 16, 16)
        const data = ctx.getImageData(0, 0, 16, 16).data
        let r = 0, g = 0, b = 0, n = 0
        for (let i = 0; i < data.length; i += 4) {
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++
        }
        if (!cancelled && n) setColor(`rgba(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)}, 0.55)`)
      } catch {
        /* image could not be read: keep the default glow */
      }
    }
    img.src = src
    return () => {
      cancelled = true
    }
  }, [src])
  return color
}

function Art({ src, label, className = '' }: { src: string | null; label: string; className?: string }) {
  if (!src) {
    return <div className={`art fallback ${className}`} aria-hidden="true">{(label || '♪').slice(0, 1).toUpperCase()}</div>
  }
  return <img className={`art ${className}`} src={src} alt="" loading="lazy" />
}

export default function App() {
  const ios = useMemo(() => isIOS(), [])

  const [booting, setBooting] = useState(true)
  const [loggedIn, setLoggedIn] = useState(isLoggedIn())
  const [loginError, setLoginError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [noDevice, setNoDevice] = useState(false)

  const [me, setMe] = useState<api.UserProfile | null>(null)
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const [homeFilter, setHomeFilter] = useState<HomeFilter>('all')
  const [menuOpen, setMenuOpen] = useState(false)

  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [recent, setRecent] = useState<{ track: Track; context: { type: string; uri: string } | null }[]>([])
  const [likedTracks, setLikedTracks] = useState<Track[] | null>(null)
  const [likedUris, setLikedUris] = useState<Set<string>>(new Set())

  const [playerState, setPlayerState] = useState<PlaybackState | null>(null)
  const [stateAt, setStateAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  const [devices, setDevices] = useState<Device[]>([])
  const [nowOpen, setNowOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [queue, setQueue] = useState<Track[] | null>(null)
  const [seekValue, setSeekValue] = useState<number | null>(null)

  const [browserDeviceId, setBrowserDeviceId] = useState<string | null>(null)
  const [browserNote, setBrowserNote] = useState<string | null>(null)
  const playerRef = useRef<{ disconnect(): void } | null>(null)

  const [mixVibe, setMixVibe] = useState('')
  const [mixBusy, setMixBusy] = useState(false)
  const [mixResult, setMixResult] = useState<MixResult | null>(null)
  const [mixNotice, setMixNotice] = useState<string | null>(null)

  const [topBusy, setTopBusy] = useState(false)
  const [topStatus, setTopStatus] = useState<string | null>(null)
  const [topUpdatedAt, setTopUpdatedAt] = useState<number | null>(getTopSongsStatus().updatedAt)

  const [searchQ, setSearchQ] = useState('')
  const [searchRes, setSearchRes] = useState<{ tracks: Track[]; playlists: Playlist[] } | null>(null)

  const [playlistTracks, setPlaylistTracks] = useState<Track[] | null>(null)
  const playlistId = route.name === 'playlist' ? route.id : null

  // ---------- Errors ----------
  const showError = useCallback((err: unknown) => {
    if (err instanceof AuthError) {
      setLoggedIn(false)
      setError(err.message)
      return
    }
    if (err instanceof ApiError && err.status === 404 && /device/i.test(err.message)) {
      setNoDevice(true)
      return
    }
    setError(friendlyMessage(err))
  }, [])

  useEffect(() => {
    if (!error) return
    const id = setTimeout(() => setError(null), 7000)
    return () => clearTimeout(id)
  }, [error])

  // ---------- Login return ----------
  useEffect(() => {
    let cancelled = false
    completeLoginIfReturning()
      .then((done) => {
        if (!cancelled && done) setLoggedIn(true)
      })
      .catch((e) => {
        if (!cancelled) setLoginError(friendlyMessage(e))
      })
      .finally(() => {
        if (!cancelled) setBooting(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // ---------- Initial data ----------
  useEffect(() => {
    if (!loggedIn) return
    let cancelled = false
    api.getMe().then((p) => !cancelled && setMe(p)).catch(showError)
    api.getMyPlaylists(50).then((p) => !cancelled && setPlaylists(p)).catch(showError)
    api
      .getRecentlyPlayed(20)
      .then((items) => {
        if (cancelled) return
        const seen = new Set<string>()
        setRecent(items.filter((i) => (seen.has(i.track.uri) ? false : (seen.add(i.track.uri), true))))
      })
      .catch(showError)
    api
      .getAllLikedTracks(300)
      .then((list) => {
        if (cancelled) return
        setLikedTracks(list)
        setLikedUris(new Set(list.map((t) => t.uri)))
      })
      .catch(showError)
    return () => {
      cancelled = true
    }
  }, [loggedIn, showError])

  // ---------- My Top Songs (manual only: runs when you tap the button) ----------
  async function runTopSongs() {
    setTopBusy(true)
    setTopStatus(null)
    try {
      const result = await updateTopSongs()
      setTopUpdatedAt(result.updatedAt)
      setTopStatus(`Playlist "My Top Songs" now has ${result.count} songs.`)
      api.getMyPlaylists(50).then(setPlaylists).catch(() => undefined)
    } catch (e) {
      showError(e)
    } finally {
      setTopBusy(false)
    }
  }

  // ---------- Mac: this browser becomes a Spotify Connect device ----------
  useEffect(() => {
    if (!loggedIn || ios) return
    let cancelled = false
    createBrowserPlayer({
      onReady: (id) => {
        if (cancelled) return
        setBrowserDeviceId(id)
        setBrowserNote(null)
      },
      onNotReady: () => {
        if (!cancelled) setBrowserDeviceId(null)
      },
      onError: (msg) => {
        if (!cancelled) setBrowserNote(msg)
      },
    })
      .then((player) => {
        if (cancelled) {
          player.disconnect()
        } else {
          playerRef.current = player
        }
      })
      .catch((e) => {
        if (!cancelled) setBrowserNote(friendlyMessage(e))
      })
    return () => {
      cancelled = true
      playerRef.current?.disconnect()
      playerRef.current = null
    }
  }, [loggedIn, ios])

  // ---------- Playback polling ----------
  const refreshPlayer = useCallback(async () => {
    try {
      const s = await api.getPlayerState()
      setPlayerState(s ?? null)
      setStateAt(Date.now())
      if (s?.device) setNoDevice(false)
    } catch (e) {
      showError(e)
    }
  }, [showError])

  useEffect(() => {
    if (!loggedIn) return
    refreshPlayer()
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refreshPlayer()
    }, 3000)
    return () => clearInterval(id)
  }, [loggedIn, refreshPlayer])

  // Tick once a second so the progress bar moves between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const progressMs = useMemo(() => {
    if (!playerState) return 0
    const base = playerState.progress_ms ?? 0
    const elapsed = playerState.is_playing ? now - stateAt : 0
    const duration = playerState.item?.duration_ms ?? Number.MAX_SAFE_INTEGER
    return Math.min(base + elapsed, duration)
  }, [playerState, now, stateAt])

  const activeDeviceId = playerState?.device?.id ?? null
  const targetDeviceId = (): string | null => activeDeviceId ?? browserDeviceId ?? null

  // ---------- Devices ----------
  const loadDevices = useCallback(async () => {
    try {
      setDevices(await api.getDevices())
    } catch (e) {
      showError(e)
    }
  }, [showError])

  useEffect(() => {
    if (sheetOpen) loadDevices()
  }, [sheetOpen, loadDevices])

  // ---------- Actions ----------
  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn()
        setTimeout(refreshPlayer, 600)
      } catch (e) {
        showError(e)
      }
    },
    [refreshPlayer, showError],
  )

  const playContext = (contextUri: string, offsetUri?: string) => {
    const deviceId = targetDeviceId()
    if (!deviceId) return setNoDevice(true)
    setNoDevice(false)
    run(() => api.startPlayback({ deviceId, contextUri, offsetUri }))
  }

  const playTracks = (tracks: Track[], index = 0) => {
    const deviceId = targetDeviceId()
    if (!deviceId) return setNoDevice(true)
    setNoDevice(false)
    const uris = tracks.slice(index, index + 100).map((t) => t.uri)
    if (uris.length === 0) return
    run(() => api.startPlayback({ deviceId, uris }))
  }

  const togglePlay = () => {
    if (!playerState) {
      if (likedTracks && likedTracks.length) return playTracks(likedTracks, 0)
      return setNoDevice(true)
    }
    const deviceId = targetDeviceId()
    if (playerState.is_playing) return run(() => api.pausePlayback(activeDeviceId))
    if (!deviceId) return setNoDevice(true)
    run(() => api.resumePlayback(deviceId))
  }

  const toggleLike = async (track: Track) => {
    const wasLiked = likedUris.has(track.uri)
    const next = new Set(likedUris)
    if (wasLiked) next.delete(track.uri)
    else next.add(track.uri)
    setLikedUris(next)
    if (wasLiked) setLikedTracks((prev) => (prev ? prev.filter((t) => t.uri !== track.uri) : prev))
    else setLikedTracks((prev) => (prev ? [track, ...prev] : prev))
    try {
      if (wasLiked) await api.removeTracks([track.uri])
      else await api.saveTracks([track.uri])
    } catch (e) {
      setLikedUris(likedUris)
      showError(e)
    }
  }

  const cycleRepeat = () => {
    const current = playerState?.repeat_state ?? 'off'
    const next = REPEAT_ORDER[(REPEAT_ORDER.indexOf(current) + 1) % REPEAT_ORDER.length]
    run(() => api.setRepeat(next))
  }

  const makeMix = async () => {
    if (!mixVibe.trim()) {
      setError('Type a vibe first, like "rainy night drive".')
      return
    }
    setMixBusy(true)
    setMixResult(null)
    setMixNotice(null)
    try {
      const result = await buildMix(mixVibe)
      setMixResult(result)
      if (result.notes.length) setMixNotice(result.notes.join(' '))
    } catch (e) {
      showError(e)
    } finally {
      setMixBusy(false)
    }
  }

  const saveMix = async () => {
    if (!mixResult) return
    try {
      const pl = await api.createPlaylist(mixResult.name, mixResult.description)
      await api.addTracksToPlaylist(
        pl.id,
        mixResult.tracks.map((t) => t.uri),
      )
      setMixNotice(`Saved "${mixResult.name}" to your playlists.`)
      api.getMyPlaylists(50).then(setPlaylists).catch(() => undefined)
    } catch (e) {
      showError(e)
    }
  }

  // Search (debounced)
  useEffect(() => {
    if (route.name !== 'search') return
    const q = searchQ.trim()
    if (!q) {
      setSearchRes(null)
      return
    }
    const id = setTimeout(() => {
      api.searchAll(q).then(setSearchRes).catch(showError)
    }, 450)
    return () => clearTimeout(id)
  }, [searchQ, route.name, showError])

  // Playlist detail
  useEffect(() => {
    if (!playlistId) return
    let cancelled = false
    setPlaylistTracks(null)
    api
      .getPlaylistTracks(playlistId, 100)
      .then((t) => !cancelled && setPlaylistTracks(t))
      .catch((e) => {
        if (!cancelled) {
          showError(e)
          setPlaylistTracks([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [playlistId, showError])

  // Queue (Now Playing)
  useEffect(() => {
    if (!showQueue) return
    api
      .getQueue()
      .then((q) => setQueue(q.queue ?? []))
      .catch(showError)
  }, [showQueue, showError])

  const go = (r: Route) => {
    setRoute(r)
    setMenuOpen(false)
    window.scrollTo({ top: 0 })
  }

  const logout = () => {
    clearTokens()
    playerRef.current?.disconnect()
    setLoggedIn(false)
    setMenuOpen(false)
    setMe(null)
    setPlayerState(null)
  }

  // ---------- Derived lists ----------
  const quickTiles = useMemo(() => {
    const seen = new Set<string>()
    const picks = playlists.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))).slice(0, 5)
    return picks
  }, [playlists])

  const currentTrack = playerState?.item ?? null
  const currentLiked = currentTrack ? likedUris.has(currentTrack.uri) : false
  const mainArt = pickImage(currentTrack?.album?.images, 'big')
  const glow = useAlbumColor(mainArt)

  // ---------- Views ----------
  const renderNoDevice = () => (
    <section className="card notice" role="status">
      <h3>No active device found</h3>
      {ios ? (
        <p>
          Open the Spotify app on your iPhone (or another device), start anything for a moment, then tap Retry. This app
          controls that device; it can't play music on this iPhone's browser.
        </p>
      ) : (
        <p>
          Open the Spotify app on your phone or computer and start anything, or click "Use this browser" in the device
          list below.
        </p>
      )}
      <div className="row">
        <button
          className="pill"
          onClick={() => {
            setNoDevice(false)
            refreshPlayer()
            loadDevices()
          }}
        >
          Retry
        </button>
        <button className="pill ghost" onClick={() => setSheetOpen(true)}>
          Choose device
        </button>
      </div>
    </section>
  )

  const renderHome = () => (
    <>
      <h1 className="greeting">
        {greeting()}
        {me?.display_name ? `, ${me.display_name.split(' ')[0]}` : ''}
      </h1>

      <div className="chips" role="tablist" aria-label="Home filter">
        {(['all', 'playlists', 'recent'] as HomeFilter[]).map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={homeFilter === f}
            className={`chip ${homeFilter === f ? 'active' : ''}`}
            onClick={() => setHomeFilter(f)}
          >
            {f === 'all' ? 'All' : f === 'playlists' ? 'Playlists' : 'Recent'}
          </button>
        ))}
      </div>

      {noDevice && renderNoDevice()}

      {homeFilter !== 'recent' && (
        <section className="quick-grid" aria-label="Quick access">
          <button className="tile press" onClick={() => go({ name: 'liked' })}>
            <span className="liked-art" aria-hidden="true">♥</span>
            <span className="tile-name">Liked Songs</span>
          </button>
          {quickTiles.map((p) => (
            <button
              key={p.id}
              className="tile press"
              onClick={() => go({ name: 'playlist', id: p.id, title: p.name })}
            >
              <Art src={pickImage(p.images, 'small')} label={p.name} className="tile-art" />
              <span className="tile-name">{p.name}</span>
            </button>
          ))}
        </section>
      )}

      {homeFilter === 'all' && (
        <section className="card top-card">
          <h2>My Top Songs</h2>
          <p className="muted small">
            Copies your most played songs into a playlist. It only changes when you tap the button.
            {topUpdatedAt ? ` Last updated ${new Date(topUpdatedAt).toLocaleString()}.` : ' Not created yet.'}
          </p>
          {topStatus && <p className="muted small">{topStatus}</p>}
          <div className="row">
            <button className="pill" disabled={topBusy} onClick={runTopSongs}>
              {topBusy ? 'Updating…' : 'Update My Top Songs'}
            </button>
          </div>
        </section>
      )}

      {homeFilter === 'all' && (
        <section className="card mix-card">
          <div className="orb" aria-hidden="true" />
          <div className="mix-head">
            <h2>Make a mix</h2>
            <p className="muted">Describe a vibe, get a playlist</p>
          </div>
          <form
            className="mix-form"
            onSubmit={(e) => {
              e.preventDefault()
              makeMix()
            }}
          >
            <input
              value={mixVibe}
              onChange={(e) => setMixVibe(e.target.value)}
              placeholder="e.g. rainy night drive, focus, hype workout"
              maxLength={80}
              aria-label="Describe a vibe"
            />
            <button className="pill" type="submit" disabled={mixBusy}>
              {mixBusy ? 'Mixing…' : 'Mix'}
            </button>
          </form>
          {mixResult && (
            <div className="mix-result">
              <p>
                <strong>{mixResult.name}</strong> · {mixResult.tracks.length} songs
              </p>
              <div className="row">
                <button className="pill" onClick={() => playTracks(mixResult.tracks, 0)}>
                  Play mix
                </button>
                <button className="pill ghost" onClick={saveMix}>
                  Save as playlist
                </button>
              </div>
            </div>
          )}
          {mixNotice && <p className="muted small">{mixNotice}</p>}
        </section>
      )}

      {(homeFilter === 'all' || homeFilter === 'recent') && (
        <section>
          <h2 className="section-title">Jump back in</h2>
          {recent.length === 0 ? (
            <p className="muted">Songs you play will show up here.</p>
          ) : (
            <div className="carousel" role="list">
              {recent.slice(0, 12).map(({ track, context }) => (
                <button
                  key={track.uri}
                  role="listitem"
                  className="jump-card press"
                  onClick={() =>
                    context && (context.type === 'album' || context.type === 'playlist')
                      ? playContext(context.uri, track.uri)
                      : playTracks([track], 0)
                  }
                >
                  <Art src={pickImage(track.album?.images)} label={track.name} className="jump-art" />
                  <span className="jump-title">{track.name}</span>
                  <span className="muted small">{artistLine(track)}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {homeFilter === 'playlists' && (
        <section>
          <h2 className="section-title">Your playlists</h2>
          {renderPlaylistList(playlists)}
        </section>
      )}
    </>
  )

  const renderPlaylistList = (list: Playlist[]) =>
    list.length === 0 ? (
      <p className="muted">No playlists yet.</p>
    ) : (
      <ul className="list">
        {list.map((p) => (
          <li key={p.id}>
            <button className="row-item press" onClick={() => go({ name: 'playlist', id: p.id, title: p.name })}>
              <Art src={pickImage(p.images, 'small')} label={p.name} className="thumb" />
              <span className="grow">
                <span className="row-title">{p.name}</span>
                <span className="muted small">{p.owner?.display_name ?? 'Playlist'}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    )

  const renderTrackList = (list: Track[] | null, onPlayIndex: (i: number) => void, emptyText: string) => {
    if (list === null) return <p className="muted">Loading…</p>
    if (list.length === 0) return <p className="muted">{emptyText}</p>
    return (
      <ul className="list">
        {list.map((t, i) => (
          <li key={`${t.uri}-${i}`} className="track-row">
            <button className="row-item press grow-btn" onClick={() => onPlayIndex(i)}>
              <Art src={pickImage(t.album?.images, 'small')} label={t.name} className="thumb" />
              <span className="grow">
                <span className={`row-title ${currentTrack?.uri === t.uri ? 'accent' : ''}`}>{t.name}</span>
                <span className="muted small">{artistLine(t)}</span>
              </span>
            </button>
            <button
              className={`icon-btn small ${likedUris.has(t.uri) ? 'liked' : ''}`}
              aria-label={likedUris.has(t.uri) ? 'Unlike' : 'Like'}
              onClick={() => toggleLike(t)}
            >
              {likedUris.has(t.uri) ? '♥' : '♡'}
            </button>
          </li>
        ))}
      </ul>
    )
  }

  const renderLibrary = () => (
    <>
      <h1 className="page-title">Library</h1>
      {renderPlaylistList(playlists)}
    </>
  )

  const renderLiked = () => (
    <>
      <h1 className="page-title">Liked Songs</h1>
      <div className="row">
        <button
          className="pill"
          disabled={!likedTracks?.length}
          onClick={() => likedTracks && playTracks(likedTracks, 0)}
        >
          Play
        </button>
      </div>
      {renderTrackList(likedTracks, (i) => likedTracks && playTracks(likedTracks, i), 'No liked songs yet. Tap ♡ on any song to like it.')}
    </>
  )

  const renderSearch = () => (
    <>
      <input
        className="search-input"
        autoFocus
        value={searchQ}
        onChange={(e) => setSearchQ(e.target.value)}
        placeholder="Songs or playlists"
        aria-label="Search Spotify"
      />
      {!searchQ.trim() && <p className="muted">Type to search songs and playlists.</p>}
      {searchRes && (
        <>
          <h2 className="section-title">Songs</h2>
          {renderTrackList(searchRes.tracks, (i) => playTracks(searchRes.tracks, i), 'No songs found.')}
          <h2 className="section-title">Playlists</h2>
          {renderPlaylistList(searchRes.playlists)}
        </>
      )}
    </>
  )

  const renderPlaylist = () => {
    if (route.name !== 'playlist') return null
    return (
      <>
        <button className="back" onClick={() => go({ name: 'library' })}>
          ‹ Back
        </button>
        <h1 className="page-title">{route.title}</h1>
        <div className="row">
          <button className="pill" onClick={() => playContext(`spotify:playlist:${route.id}`)}>
            Play playlist
          </button>
        </div>
        {renderTrackList(playlistTracks, (i) => playlistTracks && playTracks(playlistTracks, i), 'No songs here, or Spotify does not share them for this playlist.')}
      </>
    )
  }

  const renderYou = () => (
    <>
      <h1 className="page-title">You</h1>
      <section className="card">
        <p className="row-title">{me?.display_name ?? 'Spotify account'}</p>
        <p className="muted small">
          {ios
            ? 'iPhone mode: music plays on another Spotify device. Pick one below.'
            : 'Mac mode: this browser can play music, or you can pick another device.'}
        </p>
        <div className="row">
          <button className="pill" onClick={() => setSheetOpen(true)}>
            Devices
          </button>
          <button className="pill ghost" onClick={() => refreshPlayer()}>
            Refresh
          </button>
        </div>
      </section>
      <section className="card small">
        <p className="muted small">Redirect address in use (must match the Spotify dashboard):</p>
        <p className="mono small">{getRedirectUri()}</p>
        {browserNote && <p className="muted small">Browser player: {browserNote}</p>}
      </section>
      <button className="pill ghost danger" onClick={logout}>
        Log out
      </button>
    </>
  )

  const renderCurrentView = () => {
    switch (route.name) {
      case 'home':
        return renderHome()
      case 'library':
        return renderLibrary()
      case 'liked':
        return renderLiked()
      case 'search':
        return renderSearch()
      case 'playlist':
        return renderPlaylist()
      case 'you':
        return renderYou()
    }
  }

  // ---------- Early returns ----------
  if (booting) {
    return (
      <div className="carbon screen-center">
        <p className="muted">Loading…</p>
      </div>
    )
  }

  if (!loggedIn) {
    return (
      <div className="carbon screen-center">
        <div className="login card">
          <div className="avatar big" aria-hidden="true">M</div>
          <h1>{APP_NAME}</h1>
          <p className="muted">A personal player for your Spotify account. Needs Spotify Premium.</p>
          {(loginError || error) && <p className="error" role="alert">{loginError ?? error}</p>}
          <button
            className="pill wide"
            onClick={() => {
              startLogin().catch((e) => setLoginError(friendlyMessage(e)))
            }}
          >
            Log in with Spotify
          </button>
          <p className="muted small">
            Development Mode apps only let accounts on the app's user list sign in.
          </p>
        </div>
      </div>
    )
  }

  // ---------- Main layout ----------
  const deviceLabel = activeDeviceId
    ? `Playing on ${playerState?.device?.name ?? 'a device'}`
    : browserDeviceId
      ? 'Ready to play in this browser'
      : ios
        ? 'No device playing'
        : 'Connecting this browser…'

  return (
    <div className="carbon app">
      <header className="topbar glass">
        <button className="avatar" onClick={() => go({ name: 'you' })} aria-label="Open your account">
          {me?.images?.[0]?.url ? <img src={me.images[0].url} alt="" /> : (me?.display_name ?? 'M').slice(0, 1)}
        </button>
        <nav className="chips compact" aria-label="Quick filters">
          {(['all', 'playlists', 'recent'] as HomeFilter[]).map((f) => (
            <button
              key={f}
              className={`chip ${route.name === 'home' && homeFilter === f ? 'active' : ''}`}
              onClick={() => {
                setHomeFilter(f)
                go({ name: 'home' })
              }}
            >
              {f === 'all' ? 'All' : f === 'playlists' ? 'Playlists' : 'Recent'}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <button className="icon-btn" aria-label="Search" onClick={() => go({ name: 'search' })}>
            ⌕
          </button>
          <div className="menu-wrap">
            <button className="icon-btn" aria-label="More options" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
              ⋯
            </button>
            {menuOpen && (
              <div className="menu glass" role="menu">
                <button role="menuitem" onClick={() => { setSheetOpen(true); setMenuOpen(false) }}>Devices</button>
                <button role="menuitem" onClick={() => { refreshPlayer(); loadDevices(); setMenuOpen(false) }}>Refresh</button>
                <button role="menuitem" className="danger" onClick={logout}>Log out</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div className="toast glass" role="alert">
          <span>{error}</span>
          <button aria-label="Dismiss" onClick={() => setError(null)}>×</button>
        </div>
      )}

      <main className="content">{renderCurrentView()}</main>

      {currentTrack && (
        <button className="mini glass press" onClick={() => setNowOpen(true)} aria-label="Open Now Playing">
          <Art src={pickImage(currentTrack.album?.images, 'small')} label={currentTrack.name} className="mini-art" />
          <span className="grow mini-text">
            <span className="row-title">{currentTrack.name}</span>
            <span className="muted small">{artistLine(currentTrack)}</span>
          </span>
          <span
            className="icon-btn"
            role="button"
            tabIndex={0}
            aria-label={playerState?.is_playing ? 'Pause' : 'Play'}
            onClick={(e) => {
              e.stopPropagation()
              togglePlay()
            }}
          >
            {playerState?.is_playing ? '❚❚' : '▶'}
          </span>
          <span
            className="icon-btn"
            role="button"
            tabIndex={0}
            aria-label="Next"
            onClick={(e) => {
              e.stopPropagation()
              run(() => api.skipNext())
            }}
          >
            ⏭
          </span>
          <span className="mini-progress" aria-hidden="true">
            <span style={{ width: `${Math.min(100, (progressMs / (currentTrack.duration_ms || 1)) * 100)}%` }} />
          </span>
        </button>
      )}

      <nav className="tabbar-wrap" aria-label="Main">
        <div className="tabbar glass">
          {([
            ['home', 'Home', '⌂'],
            ['library', 'Library', '▤'],
            ['liked', 'Liked', '♥'],
            ['you', 'You', '◉'],
          ] as const).map(([name, label, icon]) => (
            <button
              key={name}
              className={`tab ${route.name === name ? 'active' : ''}`}
              aria-current={route.name === name ? 'page' : undefined}
              onClick={() => go({ name } as Route)}
            >
              <span aria-hidden="true">{icon}</span>
              <span>{label}</span>
            </button>
          ))}
        </div>
        <button className="search-fab glass press" aria-label="Search" onClick={() => go({ name: 'search' })}>
          ⌕
        </button>
      </nav>

      {nowOpen && currentTrack && (
        <div className="now glass-deep" style={{ ['--glow' as string]: glow }} role="dialog" aria-label="Now Playing">
          <div className="now-glow" aria-hidden="true" />
          <div className="now-inner">
            <div className="now-top">
              <button className="icon-btn" aria-label="Close Now Playing" onClick={() => setNowOpen(false)}>⌄</button>
              <span className="muted small">{deviceLabel}</span>
              <button className="icon-btn" aria-label="Choose device" onClick={() => setSheetOpen(true)}>⎚</button>
            </div>

            <Art src={mainArt} label={currentTrack.name} className="now-art" />

            <div className="now-meta">
              <div className="grow">
                <h2>{currentTrack.name}</h2>
                <p className="muted">{artistLine(currentTrack)}</p>
              </div>
              <button
                className={`icon-btn ${currentLiked ? 'liked' : ''}`}
                aria-label={currentLiked ? 'Unlike song' : 'Like song'}
                onClick={() => toggleLike(currentTrack)}
              >
                {currentLiked ? '♥' : '♡'}
              </button>
            </div>

            <div className="seek">
              <input
                type="range"
                min={0}
                max={currentTrack.duration_ms}
                value={seekValue ?? progressMs}
                aria-label="Seek"
                onChange={(e) => setSeekValue(Number(e.target.value))}
                onPointerUp={(e) => {
                  const ms = Number((e.target as HTMLInputElement).value)
                  setSeekValue(null)
                  run(() => api.seekTo(ms))
                }}
                onKeyUp={() => {
                  if (seekValue !== null) {
                    run(() => api.seekTo(seekValue))
                    setSeekValue(null)
                  }
                }}
                style={{ ['--pct' as string]: `${(((seekValue ?? progressMs) / (currentTrack.duration_ms || 1)) * 100).toFixed(2)}%` }}
              />
              <div className="muted small times">
                <span>{formatTime(seekValue ?? progressMs)}</span>
                <span>{formatTime(currentTrack.duration_ms)}</span>
              </div>
            </div>

            <div className="transport">
              <button className={`icon-btn ${playerState?.shuffle_state ? 'on' : ''}`} aria-label="Shuffle" onClick={() => run(() => api.setShuffle(!playerState?.shuffle_state))}>⤨</button>
              <button className="icon-btn big" aria-label="Previous" onClick={() => run(() => api.skipPrevious())}>⏮</button>
              <button className="play press" aria-label={playerState?.is_playing ? 'Pause' : 'Play'} onClick={togglePlay}>
                {playerState?.is_playing ? '❚❚' : '▶'}
              </button>
              <button className="icon-btn big" aria-label="Next" onClick={() => run(() => api.skipNext())}>⏭</button>
              <button
                className={`icon-btn ${playerState?.repeat_state && playerState.repeat_state !== 'off' ? 'on' : ''}`}
                aria-label={`Repeat: ${playerState?.repeat_state ?? 'off'}`}
                onClick={cycleRepeat}
              >
                {playerState?.repeat_state === 'track' ? '⟲¹' : '⟲'}
              </button>
            </div>

            <button className="pill ghost wide" onClick={() => setShowQueue((v) => !v)} aria-expanded={showQueue}>
              {showQueue ? 'Hide queue' : 'Up next'}
            </button>
            {showQueue && (
              <div className="queue">
                {queue === null ? (
                  <p className="muted small">Loading queue…</p>
                ) : queue.length === 0 ? (
                  <p className="muted small">Nothing queued yet.</p>
                ) : (
                  <ul className="list">
                    {queue.slice(0, 15).map((t, i) => (
                      <li key={`${t.uri}-${i}`} className="row-item">
                        <Art src={pickImage(t.album?.images, 'small')} label={t.name} className="thumb" />
                        <span className="grow">
                          <span className="row-title">{t.name}</span>
                          <span className="muted small">{artistLine(t)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {sheetOpen && (
        <div className="sheet-backdrop" onClick={() => setSheetOpen(false)}>
          <div className="sheet glass-deep" role="dialog" aria-label="Choose a device" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2>Devices</h2>
              <button className="icon-btn" aria-label="Close" onClick={() => setSheetOpen(false)}>×</button>
            </div>
            {devices.length === 0 ? (
              <p className="muted">
                No devices found. Open the Spotify app on your phone or computer, start a song for a moment, then tap Refresh.
              </p>
            ) : (
              <ul className="list">
                {devices.map((d) => (
                  <li key={d.id ?? d.name}>
                    <button
                      className={`row-item press ${d.is_active ? 'active-device' : ''}`}
                      disabled={!d.id || d.is_restricted}
                      onClick={() => {
                        if (!d.id) return
                        run(() => api.transferPlayback(d.id as string, true))
                        setSheetOpen(false)
                      }}
                    >
                      <span className="grow">
                        <span className="row-title">{d.name}</span>
                        <span className="muted small">
                          {d.type}
                          {d.is_active ? ' · playing now' : ''}
                          {d.is_restricted ? ' · cannot be controlled' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {browserDeviceId && !devices.some((d) => d.id === browserDeviceId) && (
              <button className="pill wide" onClick={() => { run(() => api.transferPlayback(browserDeviceId, true)); setSheetOpen(false) }}>
                Use this browser
              </button>
            )}
            {browserNote && <p className="muted small">{browserNote}</p>}
            {activeDeviceId && playerState?.device?.volume_percent != null && (
              <label className="volume">
                <span className="muted small">Volume</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  defaultValue={playerState.device.volume_percent ?? 50}
                  onMouseUp={(e) => run(() => api.setVolume(Number((e.target as HTMLInputElement).value)))}
                  onTouchEnd={(e) => run(() => api.setVolume(Number((e.target as HTMLInputElement).value)))}
                  aria-label="Volume"
                />
              </label>
            )}
            <button className="pill ghost wide" onClick={loadDevices}>Refresh devices</button>
          </div>
        </div>
      )}
    </div>
  )
}
