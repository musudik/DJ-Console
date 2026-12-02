/*
 * YouTube stream deck — plays inside YouTube's IFrame player (allowed by YouTube's terms).
 * Tempo (0.25x-2x), seek, play/pause and volume work; EQ / FX / scratching are not
 * possible on an iframe. For full control use the optional backend ("YouTube (full control)").
 */
declare global { interface Window { YT: any; onYouTubeIframeAPIReady: () => void; } }
let apiPromise: Promise<void> | null = null;
function loadApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<void>((res) => {
    if (window.YT?.Player) return res();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); res(); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
  });
  return apiPromise;
}

const NOT_EMBEDDABLE = "The video's owner doesn't allow it to play outside YouTube (common for official label / VEVO music videos). Pick another upload of the song (a lyric video or audio upload usually works), or use the YouTube (full control) source.";
const YT_ERRORS: Record<number, string> = {
  2: 'YouTube rejected the video link (bad video ID).',
  5: "This video can't play in the browser's HTML5 player.",
  100: 'This video was removed or made private.',
  101: NOT_EMBEDDABLE, 150: NOT_EMBEDDABLE,
  153: 'YouTube needs to know which site is playing the video. Open the console at http://127.0.0.1:5173 (or your https site), not from a file, and reload.',
};

export class YouTubePlayer {
  error: string | null = null;
  private player: any = null; private readyP: Promise<void> | null = null;
  onChange: () => void = () => { };
  private _playing = false;
  async mount(el: HTMLElement, videoId: string) {
    await loadApi();
    this.destroy();
    this.readyP = new Promise<void>((res) => {
      this.player = new window.YT.Player(el, {
        videoId, width: '100%', height: '100%',
        playerVars: { controls: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, origin: window.location.origin },
        events: {
          onReady: () => res(),
          onStateChange: (e: any) => { this._playing = e.data === 1; if (e.data === 1) this.error = null; this.onChange(); },
          onError: (e: any) => { this._playing = false; this.error = YT_ERRORS[e.data] || `YouTube player error ${e.data}.`; this.onChange(); },
        },
      });
    });
    await this.readyP;
  }
  play() { this.player?.playVideo(); } pause() { this.player?.pauseVideo(); }
  seek(sec: number) { this.player?.seekTo(sec, true); }
  setRate(r: number) { try { this.player?.setPlaybackRate(Math.max(0.25, Math.min(2, Math.round(r * 20) / 20))); } catch { } }
  setVolume(v: number) { this.player?.setVolume(Math.round(Math.max(0, Math.min(1, v)) * 100)); }
  get playing() { return this._playing; }
  get position() { try { return this.player?.getCurrentTime() || 0; } catch { return 0; } }
  get duration() { try { return this.player?.getDuration() || 0; } catch { return 0; } }
  destroy() { try { this.player?.destroy(); } catch { } this.player = null; }
}
