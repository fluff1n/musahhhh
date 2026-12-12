import { APP_NAME } from './config'
import { getAccessToken } from './auth'

// Helpers for Mac (desktop browser) playback through the Spotify Web Playback SDK.
// On iPhone/iPad this is never loaded: iOS pauses web audio when the screen locks,
// so the iPhone only remote-controls another device.

/** True on iPhone, iPad and iPod touch (including iPadOS, which reports as a Mac). */
export function isIOS(): boolean {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua)) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

interface SpotifyPlayerInstance {
  connect(): Promise<boolean>
  disconnect(): void
  addListener(event: string, cb: (data: any) => void): boolean
  removeListener(event: string): boolean
  togglePlay(): Promise<void>
  nextTrack(): Promise<void>
  previousTrack(): Promise<void>
  seek(ms: number): Promise<void>
  setVolume(v: number): Promise<void>
  getCurrentState(): Promise<any>
}

declare global {
  interface Window {
    Spotify?: { Player: new (opts: any) => SpotifyPlayerInstance }
    onSpotifyWebPlaybackSDKReady?: () => void
  }
}

let sdkPromise: Promise<void> | null = null

/** Loads Spotify's player script once. */
export function loadPlaybackSdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve()
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise<void>((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve()
    const script = document.createElement('script')
    script.src = 'https://sdk.scdn.co/spotify-player.js'
    script.async = true
    script.onerror = () => {
      sdkPromise = null
      reject(new Error("Couldn't load Spotify's player. Check your internet connection and refresh."))
    }
    document.body.appendChild(script)
  })
  return sdkPromise
}

export interface BrowserPlayerHandlers {
  onReady: (deviceId: string) => void
  onNotReady: () => void
  onError: (message: string) => void
}

/** Creates the in-browser Spotify Connect device for this Mac. */
export async function createBrowserPlayer(handlers: BrowserPlayerHandlers): Promise<SpotifyPlayerInstance> {
  await loadPlaybackSdk()
  if (!window.Spotify) throw new Error("Spotify's player did not start.")

  const player = new window.Spotify.Player({
    name: `${APP_NAME} (this browser)`,
    getOAuthToken: (cb: (token: string) => void) => {
      getAccessToken()
        .then(cb)
        .catch(() => handlers.onError('Your Spotify session ended. Please log in again.'))
    },
    volume: 0.8,
  })

  player.addListener('ready', ({ device_id }: { device_id: string }) => handlers.onReady(device_id))
  player.addListener('not_ready', () => handlers.onNotReady())
  player.addListener('initialization_error', ({ message }: { message: string }) =>
    handlers.onError(`This browser can't play music here (${message}). Try Chrome or Safari on a Mac.`),
  )
  player.addListener('authentication_error', () =>
    handlers.onError('Spotify needs you to log in again.'),
  )
  player.addListener('account_error', () =>
    handlers.onError('Playing music in the browser needs a Spotify Premium account.'),
  )
  player.addListener('playback_error', ({ message }: { message: string }) =>
    handlers.onError(`Playback hiccup: ${message}. Try pressing play again.`),
  )

  await player.connect()
  return player
}
