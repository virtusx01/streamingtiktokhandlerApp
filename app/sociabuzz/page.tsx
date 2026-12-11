'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Copy, LoaderCircle, Play, RefreshCw, Save, Settings, Upload, Volume2, VolumeX, X } from 'lucide-react';
import { Realtime, type InboundMessage } from 'ably';
import { getMediaShareCurrencyCode, getMediaShareDurationMs } from '@/lib/sociabuzz-media-duration';
import { buildSociaBuzzSpeechText, cancelSociaBuzzSpeech, speakSociaBuzzAlert } from '@/lib/sociabuzz-tts';

type AlertConfig = {
  mode: 'default' | 'custom';
  html: string;
  css: string;
  javascript: string;
  durationMs: number;
  useCustomSound: boolean;
  customSoundUrl: string;
  mediaShareSoundUrl: string;
  mediaShareTTS: boolean;
  mediaShareSequence: MediaShareSequenceStep[];
  defaultMediaUrl: string;
  customMediaWidth: number;
  customMediaHeight: number;
  mediaShareWidth: number;
  mediaShareHeight: number;
  ttsVoice: string;
  ttsRate: number;
  ttsPitch: number;
  webhookTokenConfigured: boolean;
};

type MediaShareSequenceStep = 'sound' | 'tts' | 'media';

const DEFAULT_MEDIA_SHARE_SEQUENCE: MediaShareSequenceStep[] = ['media', 'sound', 'tts'];
const MEDIA_SHARE_SEQUENCE_LABELS: Record<MediaShareSequenceStep, string> = {
  sound: 'Suara notifikasi',
  tts: 'TTS donasi',
  media: 'MediaShare',
};

type ResponsiveVoiceOption = {
  name: string;
  flag: string;
  lang: string;
  gender: string;
  provider: string | null;
  isByok: boolean;
  deprecated: boolean;
};

type AlertData = {
  frameNonce?: string;
  amount: string;
  supporter: string;
  message: string;
  mediaUrl: string;
  shareUrl?: string;
  isNsfw?: boolean;
  soundUrl?: string;
  fromText?: string;
  raw?: {
    amount: string | number | null;
    supporter: string | number | null;
    message: string | number | null;
    mediaUrl: string | number | null;
    shareUrl?: string | null;
    isNsfw?: boolean | null;
    soundUrl?: string | null;
    fromText: string | number | null;
    payload: unknown;
  };
};

type WebhookLog = {
  id: string;
  receivedAt: string;
  eventType: string;
  payloadFields: { path: string; value: string }[];
  mapped: AlertData;
};

type AudioStatus = 'locked' | 'ready' | 'checking' | 'playing' | 'speaking' | 'error';

type SharePlayerOverlay = {
  url: string;
  startSeconds: number;
  left: number;
  top: number;
  width: number;
  height: number;
  playing: boolean;
};

type SociaBuzzOverlayOptions = {
  colorName: string;
  alphaName: number;
  colorNote: string;
  alphaNote: number;
  colorFrom: string;
  alphaFrom: number;
  mediashareActive: boolean;
  mediashareTTS: boolean;
  font: string;
  mediashareNSFW: boolean;
  mediaSharePricePerSecond: number;
  mediaShareMaxSeconds: number;
  mediaShareMinimumAmount: number;
  customized: {
    name: boolean;
    note: boolean;
    from: boolean;
    font: boolean;
  };
};

type SociaBuzzShareCandidate = {
  shareUrl: string;
  amount: string;
  receivedAt: number;
  startSeconds: number;
};

function normalizeSupportedShareUrl(value: string): string | null {
  const candidates = value.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [value.trim()];
  for (const candidate of candidates) {
    try {
      const normalizedCandidate = candidate.replace(/&amp;/gi, '&').replace(/[.,;!?]+$/, '');
      const directVideoUrl = normalizeDirectVideoUrl(normalizedCandidate);
      if (directVideoUrl) return directVideoUrl;
      const url = new URL(normalizedCandidate);
      const host = url.hostname.toLowerCase();
      const supportedHost = host === 'youtu.be' ||
        host === 'youtube.com' || host.endsWith('.youtube.com') ||
        host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com') ||
        host === 'tiktok.com' || host.endsWith('.tiktok.com') ||
        host === 'instagram.com' || host.endsWith('.instagram.com');
      if (url.protocol === 'https:' && supportedHost) return url.toString();
    } catch {
      continue;
    }
  }
  return null;
}

function findSupportedShareUrl(value: unknown, depth = 0): string | null {
  if (depth > 7 || value === null || value === undefined) return null;
  if (typeof value === 'string') return normalizeSupportedShareUrl(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = findSupportedShareUrl(item, depth + 1);
      if (url) return url;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      const url = findSupportedShareUrl(item, depth + 1);
      if (url) return url;
    }
  }
  return null;
}

function normalizeDirectVideoUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/\.(mp4|webm|m4v|mov)$/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function getSharePlayerEmbedUrl(shareUrl: string, startSeconds = 0, playing = false): string | null {
  const directVideoUrl = normalizeDirectVideoUrl(shareUrl);
  if (directVideoUrl) return directVideoUrl;
  const normalizedUrl = normalizeSupportedShareUrl(shareUrl);
  if (!normalizedUrl) return null;

  const url = new URL(normalizedUrl);
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  if (
    host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com') ||
    host === 'youtu.be'
  ) {
    const pathVideoId = ['shorts', 'embed', 'live'].includes(parts[0])
      ? parts[1]
      : host === 'youtu.be' ? parts[0] : '';
    const videoId = url.searchParams.get('videoId') ||
      url.searchParams.get('video_id') ||
      url.searchParams.get('v') ||
      pathVideoId ||
      '';
    if (!/^[\w-]{11}$/.test(videoId)) return null;
    const params = new URLSearchParams({
      autoplay: playing ? '1' : '0',
      controls: '1',
      enablejsapi: '1',
      mute: '1',
      playsinline: '1',
      rel: '0',
      origin: window.location.origin,
      widget_referrer: `${window.location.origin}${window.location.pathname}`,
    });
    if (Number.isFinite(startSeconds) && startSeconds > 0) {
      params.set('start', String(Math.floor(startSeconds)));
    }
    return `https://www.youtube.com/embed/${videoId}?${params}`;
  }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const videoIndex = parts.indexOf('video');
    const videoId = videoIndex >= 0 ? parts[videoIndex + 1] || '' : '';
    if (!/^\d+$/.test(videoId)) return null;
    const params = new URLSearchParams({
      autoplay: playing ? '1' : '0',
      force_muted: '0',
      controls: '1',
    });
    return `https://www.tiktok.com/player/v1/${videoId}?${params}`;
  }
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const mediaIndex = parts.findIndex(part => ['reel', 'p', 'tv'].includes(part));
    if (mediaIndex < 0 || !parts[mediaIndex + 1]) return null;
    return `https://www.instagram.com/${parts[mediaIndex]}/${encodeURIComponent(parts[mediaIndex + 1])}/embed/`;
  }
  return null;
}

function SociaBuzzShareEmbed({
  overlay,
  durationMs,
  remainingMs,
  onStarted,
  onUnavailable,
}: {
  overlay: SharePlayerOverlay;
  durationMs: number | null;
  remainingMs: number | null;
  onStarted: () => void;
  onUnavailable: () => void;
}) {
  const style = {
    position: 'fixed' as const,
    left: overlay.left,
    top: overlay.top,
    width: overlay.width,
    height: overlay.height,
    zIndex: 50,
    border: 0,
    background: 'transparent',
  };
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameLoadVersion, setFrameLoadVersion] = useState(0);
  const durationIndicator = overlay.playing && durationMs !== null ? (
    <div
      role="status"
      aria-live="off"
      className="fixed z-[60] rounded-md border border-white/15 bg-slate-950/95 px-2 py-1.5 text-xs font-semibold text-white shadow-lg"
      style={{
        left: overlay.left,
        top: Math.min(overlay.top + overlay.height + 6, Math.max(8, window.innerHeight - 64)),
        width: Math.min(overlay.width, 360),
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span>Durasi MediaShare</span>
        <span className="tabular-nums">{formatMediaShareTime(remainingMs ?? durationMs)}</span>
      </div>
      {remainingMs === null && <div className="mb-1 text-[10px] font-normal text-slate-300">Menunggu media diputar</div>}
      <div className="h-1 overflow-hidden rounded-full bg-white/20">
        <div
          className="h-full rounded-full bg-emerald-400 transition-[width] duration-1000"
          style={{ width: `${remainingMs === null ? 100 : Math.max(0, (remainingMs / durationMs) * 100)}%` }}
        />
      </div>
    </div>
  ) : null;
  const isTikTokPlayer = (() => {
    const normalizedUrl = normalizeSupportedShareUrl(overlay.url);
    if (!normalizedUrl) return false;
    const host = new URL(normalizedUrl).hostname.toLowerCase();
    return host === 'tiktok.com' || host.endsWith('.tiktok.com');
  })();
  const isYouTubePlayer = (() => {
    const normalizedUrl = normalizeSupportedShareUrl(overlay.url);
    if (!normalizedUrl) return false;
    const host = new URL(normalizedUrl).hostname.toLowerCase();
    return host === 'youtube.com' || host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com') ||
      host === 'youtu.be';
  })();

  useEffect(() => {
    if (videoRef.current) {
      if (!overlay.playing) return;
      videoRef.current.muted = true;
      videoRef.current.play().catch(error => {
        console.error('[SociaBuzz] Shared video autoplay failed:', error);
      });
    }
  }, [overlay.playing]);

  useEffect(() => {
    if (!isTikTokPlayer || !overlay.playing) return;
    let hasStartedPlayback = false;
    const handleTikTokPlayerMessage = (event: MessageEvent) => {
      let isTikTokOrigin = false;
      try {
        const host = new URL(event.origin).hostname.toLowerCase();
        isTikTokOrigin = host === 'tiktok.com' || host.endsWith('.tiktok.com');
      } catch {
        return;
      }
      if (event.source !== frameRef.current?.contentWindow || !isTikTokOrigin ||
          !event.data || typeof event.data !== 'object' ||
          event.data['x-tiktok-player'] !== true) return;

      if (event.data.type === 'onPlayerReady') {
        const player = frameRef.current?.contentWindow;
        player?.postMessage({ type: 'mute', 'x-tiktok-player': true }, 'https://www.tiktok.com');
        player?.postMessage({ type: 'play', 'x-tiktok-player': true }, 'https://www.tiktok.com');
      } else if (event.data.type === 'onStateChange' && event.data.value === 1) {
        hasStartedPlayback = true;
        frameRef.current?.contentWindow?.postMessage(
          { type: 'unMute', 'x-tiktok-player': true },
          'https://www.tiktok.com',
        );
        onStarted();
      } else if (event.data.type === 'onStateChange' && event.data.value === 0 && hasStartedPlayback) {
        onUnavailable();
      } else if (event.data.type === 'onPlayerError') {
        console.error('[SociaBuzz] TikTok player reported an error:', event.data.errorCode, event.data.errorType);
        onUnavailable();
      }
    };
    window.addEventListener('message', handleTikTokPlayerMessage);
    return () => window.removeEventListener('message', handleTikTokPlayerMessage);
  }, [isTikTokPlayer, onStarted, onUnavailable, overlay.playing]);

  useEffect(() => {
    if (!isYouTubePlayer || !overlay.playing) return;
    let hasStartedPlayback = false;
    let playbackCommandTimer: number | null = null;
    let playbackCommandTimeout: number | null = null;
    const targetOrigin = 'https://www.youtube.com';
    const requestMutedPlayback = () => {
      const player = frameRef.current?.contentWindow;
      player?.postMessage(
        JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
        targetOrigin,
      );
      player?.postMessage(
        JSON.stringify({ event: 'command', func: 'mute', args: [] }),
        targetOrigin,
      );
      player?.postMessage(
        JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
        targetOrigin,
      );
      player?.postMessage(
        JSON.stringify({ event: 'command', func: 'getPlayerState', args: [] }),
        targetOrigin,
      );
    };
    const stopPlaybackCommandRetries = () => {
      if (playbackCommandTimer !== null) {
        window.clearInterval(playbackCommandTimer);
        playbackCommandTimer = null;
      }
    };
    const handleYouTubePlayerMessage = (event: MessageEvent) => {
      let isYouTubeOrigin = false;
      try {
        const host = new URL(event.origin).hostname.toLowerCase();
        isYouTubeOrigin = host === 'youtube.com' || host.endsWith('.youtube.com') ||
          host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
      } catch {
        return;
      }
      if (event.source !== frameRef.current?.contentWindow || !isYouTubeOrigin) return;
      let data = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;
      if ((data.event === 'onStateChange' && data.info === 1) ||
          (data.event === 'infoDelivery' && data.info?.playerState === 1)) {
        hasStartedPlayback = true;
        stopPlaybackCommandRetries();
        frameRef.current?.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'unMute', args: [] }),
          targetOrigin,
        );
        onStarted();
      }
      if ((data.event === 'onStateChange' && data.info === 0) ||
          (data.event === 'infoDelivery' && data.info?.playerState === 0)) {
        if (hasStartedPlayback) onUnavailable();
      }
      if (data.event === 'onError') {
        console.error('[SociaBuzz] YouTube player reported an error:', data.info);
        onUnavailable();
      }
    };
    window.addEventListener('message', handleYouTubePlayerMessage);
    if (frameLoadVersion > 0) {
      requestMutedPlayback();
      playbackCommandTimer = window.setInterval(requestMutedPlayback, 500);
      playbackCommandTimeout = window.setTimeout(stopPlaybackCommandRetries, 10000);
    }
    return () => {
      window.removeEventListener('message', handleYouTubePlayerMessage);
      stopPlaybackCommandRetries();
      if (playbackCommandTimeout !== null) window.clearTimeout(playbackCommandTimeout);
    };
  }, [frameLoadVersion, isYouTubePlayer, onStarted, onUnavailable, overlay.playing]);

  const directVideoUrl = normalizeDirectVideoUrl(overlay.url);
  if (directVideoUrl) {
    return (
      <>
        <video
          ref={videoRef}
          src={directVideoUrl}
          title="Media yang dibagikan"
          autoPlay={overlay.playing}
          muted
          playsInline
          controls
          style={{ ...style, objectFit: 'contain' }}
          onPlaying={() => {
            if (videoRef.current) videoRef.current.muted = false;
            onStarted();
          }}
          onEnded={onUnavailable}
          onError={onUnavailable}
        />
        {durationIndicator}
      </>
    );
  }
  const embedUrl = getSharePlayerEmbedUrl(overlay.url, overlay.startSeconds, overlay.playing);
  if (!embedUrl) return null;
  return (
    <>
      <iframe
        ref={frameRef}
        title="Media yang dibagikan"
        src={embedUrl}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
        style={style}
        onLoad={() => {
          setFrameLoadVersion(version => version + 1);
          if (overlay.playing && !isTikTokPlayer && !isYouTubePlayer) onStarted();
        }}
      />
      {durationIndicator}
    </>
  );
}

function formatMediaShareTime(milliseconds: number): string {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

type SociaBuzzIdrRates = Record<string, number>;

let cachedSociaBuzzIdrRates: { rates: SociaBuzzIdrRates; fetchedAt: number } | null = null;
let sociaBuzzIdrRatesRequest: Promise<SociaBuzzIdrRates> | null = null;

async function loadSociaBuzzIdrRates(): Promise<SociaBuzzIdrRates> {
  if (cachedSociaBuzzIdrRates && Date.now() - cachedSociaBuzzIdrRates.fetchedAt < 3600000) {
    return cachedSociaBuzzIdrRates.rates;
  }
  if (sociaBuzzIdrRatesRequest) return sociaBuzzIdrRatesRequest;

  const request = (async () => {
    const response = await fetch('/api/sociabuzz/exchange-rates', { cache: 'no-store' });
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Respons kurs mata uang tidak valid.');
    }
    const data = payload as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : 'Kurs mata uang gagal dimuat.');
    }
    if (data.baseCurrency !== 'IDR' || !data.rates ||
        typeof data.rates !== 'object' || Array.isArray(data.rates)) {
      throw new Error('Respons kurs mata uang tidak lengkap.');
    }

    const rates: SociaBuzzIdrRates = {};
    for (const [currency, value] of Object.entries(data.rates)) {
      if (!/^[A-Z]{3}$/.test(currency) ||
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value <= 0) continue;
      rates[currency] = value;
    }
    if (rates.IDR !== 1) throw new Error('Kurs dasar IDR tidak valid.');
    return rates;
  })();
  sociaBuzzIdrRatesRequest = request;
  try {
    const rates = await request;
    cachedSociaBuzzIdrRates = { rates, fetchedAt: Date.now() };
    return rates;
  } finally {
    sociaBuzzIdrRatesRequest = null;
  }
}

function getSociaBuzzShareCandidate(value: unknown, eventName?: string): SociaBuzzShareCandidate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const messageType = [data.message, data.type, data.event, eventName]
    .find(item => typeof item === 'string' && ['notif_ms', 'replay_ms', 'test_ms'].includes(item.toLowerCase()));
  if (typeof messageType !== 'string') return null;

  const shareUrl = findSupportedShareUrl(data.media_share) ??
    findSupportedShareUrl(data.mediaShare) ??
    findSupportedShareUrl(data.shareUrl) ??
    findSupportedShareUrl(data.share_url) ??
    findSupportedShareUrl(data.media_share_url) ??
    findSupportedShareUrl(data.mediaShareUrl) ??
    findSupportedShareUrl(data.video_url) ??
    findSupportedShareUrl(data.videoUrl) ??
    findSupportedShareUrl(data) ??
    (typeof data.tiktok === 'string' ? normalizeDirectVideoUrl(data.tiktok) : null);
  if (!shareUrl) return null;

  const rawStartSeconds = Number(data.start_from);
  const startSeconds = Number.isFinite(rawStartSeconds) && rawStartSeconds > 0
    ? Math.max(0, Math.floor(rawStartSeconds) - 1)
    : 0;
  return {
    shareUrl,
    amount: typeof data.amount === 'string' || typeof data.amount === 'number' ? String(data.amount) : '',
    receivedAt: Date.now(),
    startSeconds,
  };
}

function comparableSociaBuzzAmount(amount: string): string {
  return amount.replace(/\D/g, '');
}

function matchesSociaBuzzShareToAlert(candidate: SociaBuzzShareCandidate, alert: AlertData): boolean {
  if (Date.now() - candidate.receivedAt > 15000) return false;
  const candidateAmount = comparableSociaBuzzAmount(candidate.amount);
  const alertAmount = comparableSociaBuzzAmount(alert.amount);
  return !candidateAmount || !alertAmount || candidateAmount === alertAmount;
}

function readSociaBuzzMediaShareProfileId(): string {
  if (typeof window === 'undefined') return '8913094574';
  const profileId = new URLSearchParams(window.location.search).get('mediashareProfileId')?.trim();
  return profileId && /^\d{4,20}$/.test(profileId) ? profileId : '8913094574';
}

const CALLBACK_URL = 'https://tiktoklistener.onrender.com/sociabuzz/callback';
const DEFAULT_HTML = '<div class="cyber-alert"><div class="custom-media"></div><div class="cyber-card"><div class="cyber-header"><span class="badge bell-ring">{amount}</span><span class="action">{from_text}</span><span class="user bell-ring">{supporter}</span></div><div class="cyber-msg">{message}</div></div></div>';
const DEFAULT_CSS = `@import url('https://fonts.googleapis.com/css2?family=Orbitron:wght@600;900&family=Rajdhani:wght@600;700&display=swap');
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;font-family:'Rajdhani',sans-serif;color:#fff;background:transparent}
body{display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;background:transparent;overflow:hidden}
.cyber-alert{display:flex;flex-direction:column;justify-content:center;align-items:center;max-width:480px;width:100%;margin:0 auto;font-family:'Rajdhani',sans-serif;animation:cyberPop .4s cubic-bezier(.18,.89,.32,1.28) forwards}
.custom-media{width:220px;height:180px;margin:0 auto 12px;display:block;border-radius:16px;background-size:contain;background-repeat:no-repeat;background-position:center;overflow:hidden;box-shadow:0 16px 35px rgba(0,0,0,.35)}
.custom-media>.custom-media-player{display:block;width:100%;height:100%;border:0;object-fit:contain}
.cyber-card{position:relative;width:100%;background:transparent;padding:0 15px;color:#fff;text-align:center;box-sizing:border-box}
.cyber-header{font-family:'Orbitron',sans-serif;font-size:1.1rem;margin-bottom:12px;text-transform:uppercase;display:flex;align-items:center;justify-content:center;flex-wrap:wrap}
.badge{background:#00ffcc;color:#0b0f19;padding:5px 12px;font-weight:900;border-radius:4px;display:inline-block;margin-right:4px;border:1.5px solid #000}
.action{color:#fff;font-size:.95rem;font-weight:700;margin:0 4px;letter-spacing:1px;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000}
.user{color:#ff007f;font-weight:900;display:inline-block;margin-left:4px;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000}
.cyber-msg{font-size:1.25rem;font-weight:700;color:#fff;line-height:1.4;border:none;padding-top:4px;word-break:break-word;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000}
.bell-ring{animation:bellShake 2s ease-in-out infinite}
@keyframes cyberPop{0%{transform:scale(.7) translateY(30px);opacity:0}100%{transform:scale(1) translateY(0);opacity:1}}
@keyframes bellShake{0%{transform:rotate(0)}5%{transform:rotate(14deg)}10%{transform:rotate(-12deg)}15%{transform:rotate(10deg)}20%{transform:rotate(-8deg)}25%{transform:rotate(4deg)}30%{transform:rotate(0)}100%{transform:rotate(0)}}`;
const SHARE_MEDIA_BRIDGE = String.raw`(() => {
  let positionSyncGeneration = 0;
  let positionSyncObserver = null;
  let positionSyncTimeout = 0;
  let positionSyncFrame = 0;
  let hasReceivedPlayerCommand = false;

  const stopPositionSync = () => {
    positionSyncGeneration += 1;
    positionSyncObserver?.disconnect();
    positionSyncObserver = null;
    window.clearTimeout(positionSyncTimeout);
    positionSyncTimeout = 0;
    window.cancelAnimationFrame(positionSyncFrame);
  };

  const isSocialUrl = value => {
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase();
      return url.protocol === 'https:' && (
        /\.(mp4|webm|m4v|mov)$/i.test(url.pathname) ||
        host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com') ||
        host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com') ||
        host === 'tiktok.com' || host.endsWith('.tiktok.com') ||
        host === 'instagram.com' || host.endsWith('.instagram.com')
      );
    } catch {
      return false;
    }
  };

  const getShareUrl = () => {
    const data = window.sociabuzz || {};
    if (isSocialUrl(data.shareUrl)) return data.shareUrl;
    if (isSocialUrl(data.mediaUrl)) return data.mediaUrl;
    if (isSocialUrl(data.soundUrl)) return data.soundUrl;
    const findShareUrl = (value, depth = 0) => {
      if (!value || depth > 6) return '';
      if (typeof value === 'string') {
        return value.match(/https:\/\/[^\s<>"')\]]+/gi)?.find(isSocialUrl) || '';
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          const found = findShareUrl(item, depth + 1);
          if (found) return found;
        }
      } else if (typeof value === 'object') {
        for (const item of Object.values(value)) {
          const found = findShareUrl(item, depth + 1);
          if (found) return found;
        }
      }
      return '';
    };
    const payloadUrl = findShareUrl(data.payload);
    if (payloadUrl) return payloadUrl;
    const text = typeof data.message === 'string' ? data.message : '';
    return text.match(/https:\/\/[^\s<>"')\]]+/gi)?.find(isSocialUrl) || '';
  };

  const getMediaSlot = () => document.querySelector('.custom-media');
  const applyMediaSlotSize = (slot, mediaShare, reserveDuration = false) => {
    const data = window.sociabuzz || {};
    let width = mediaShare ? data.mediaShareWidth : data.customMediaWidth;
    let height = mediaShare ? data.mediaShareHeight : data.customMediaHeight;
    if (mediaShare && Number.isInteger(width) && Number.isInteger(height) && height > width) {
      [width, height] = [height, width];
    }
    if (Number.isInteger(width) && width >= 120 && width <= 1920) {
      slot.style.setProperty('width', width + 'px', 'important');
    }
    if (Number.isInteger(height) && height >= 90 && height <= 1080) {
      slot.style.setProperty('height', height + 'px', 'important');
    }
    if (mediaShare && reserveDuration) slot.style.setProperty('margin-bottom', '64px', 'important');
  };

  const setDefaultMedia = () => {
    const slot = getMediaSlot();
    if (!slot) return;
    const data = window.sociabuzz || {};
    if (getShareUrl()) return;
    const mediaUrl = typeof data.mediaUrl === 'string' && data.mediaUrl
      ? data.mediaUrl
      : data.defaultMediaUrl;
    if (typeof mediaUrl !== 'string' || !mediaUrl) return;
    let url;
    try {
      url = new URL(mediaUrl);
    } catch {
      return;
    }
    if (url.protocol !== 'https:') return;
    if (/\.(mp4|webm|m4v|mov)(?:$|[?#])/i.test(url.href)) {
      const video = document.createElement('video');
      video.className = 'custom-media-player';
      video.src = url.href;
      video.autoplay = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.style.width = '100%';
      video.style.height = '100%';
      slot.replaceChildren(video);
      video.play().catch(error => console.error('[SociaBuzz] Default media autoplay failed:', error));
      return;
    }
    const image = document.createElement('img');
    image.className = 'custom-media-player';
    image.src = url.href;
    image.alt = '';
    image.style.objectFit = 'contain';
    image.addEventListener('error', () => console.error('[SociaBuzz] Default media image could not be loaded:', url.href), { once: true });
    slot.replaceChildren(image);
  };

  const renderPlayer = (shareUrl, action, startSeconds = 0) => {
    const slot = getMediaSlot();
    const notifyUnavailable = () => window.parent.postMessage({ type: 'sociabuzz:share-player-unavailable' }, '*');
    if (!slot) {
      notifyUnavailable();
      return;
    }
    stopPositionSync();
    const syncGeneration = positionSyncGeneration;
    let hasMeasuredLayout = false;
    let hasPublishedAction = false;
    applyMediaSlotSize(slot, true, action === 'play');
    const publishPosition = () => {
      if (syncGeneration !== positionSyncGeneration || !slot.isConnected) return;
      const rect = slot.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || window.innerWidth <= 0 || window.innerHeight <= 0) {
        if (!hasMeasuredLayout && !positionSyncTimeout) {
          positionSyncTimeout = window.setTimeout(() => {
            positionSyncTimeout = 0;
            publishPosition();
          }, 50);
        }
        return;
      }
      if (!hasMeasuredLayout) {
        hasMeasuredLayout = true;
        window.clearTimeout(positionSyncTimeout);
        positionSyncTimeout = window.setTimeout(stopPositionSync, 2000);
      }
      window.parent.postMessage({
        type: hasPublishedAction
          ? 'sociabuzz:share-player-position'
          : action === 'play' ? 'sociabuzz:share-player-play' : 'sociabuzz:share-player-prepare',
        shareUrl,
        startSeconds,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      }, '*');
      hasPublishedAction = true;
    };
    publishPosition();
    if (typeof ResizeObserver !== 'undefined') {
      positionSyncObserver = new ResizeObserver(publishPosition);
      positionSyncObserver.observe(slot);
    }
    let frameCount = 0;
    const followLayoutAnimation = () => {
      if (syncGeneration !== positionSyncGeneration || !slot.isConnected || frameCount >= 60) return;
      publishPosition();
      frameCount += 1;
      positionSyncFrame = window.requestAnimationFrame(followLayoutAnimation);
    };
    positionSyncFrame = window.requestAnimationFrame(followLayoutAnimation);
    document.fonts?.ready.then(publishPosition);
  };

  const requestPlayer = action => {
    const data = window.sociabuzz || {};
    const shareUrl = getShareUrl();
    const options = data.overlayOptions || {};
    const mediaShareAllowed = options.mediashareActive && !(data.isNsfw === true && !options.mediashareNSFW);
    if (!mediaShareAllowed || !shareUrl) {
      const slot = getMediaSlot();
      if (slot) applyMediaSlotSize(slot, false);
      setDefaultMedia();
      return;
    }
    renderPlayer(shareUrl, action);
  };

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    if ((event.data?.type === 'sociabuzz:share-player-prepare' ||
         event.data?.type === 'sociabuzz:share-player-play') &&
        typeof event.data.shareUrl === 'string') {
      hasReceivedPlayerCommand = true;
      const data = window.sociabuzz || {};
      const options = data.overlayOptions || {};
      if (options.mediashareActive && !(data.isNsfw === true && !options.mediashareNSFW)) {
        renderPlayer(
          event.data.shareUrl,
          event.data.type === 'sociabuzz:share-player-play' ? 'play' : 'prepare',
          Number(event.data.startSeconds) || 0,
        );
      }
    }
    if (event.data?.type === 'sociabuzz:alert-hide') {
      stopPositionSync();
      getMediaSlot()?.replaceChildren();
    }
  });
  const announceReady = (attempt = 0) => {
    const slot = getMediaSlot();
    const rect = slot?.getBoundingClientRect();
    const hasLayout = window.innerWidth > 0 && window.innerHeight > 0 &&
      (!slot || (rect && rect.width > 0 && rect.height > 0));
    if (!hasLayout && attempt < 100) {
      window.setTimeout(() => announceReady(attempt + 1), 50);
      return;
    }
    if (!hasReceivedPlayerCommand) requestPlayer('prepare');
    window.parent.postMessage({
      type: 'sociabuzz:alert-ready',
      frameNonce: window.sociabuzz?.frameNonce,
    }, '*');
  };
  announceReady();
})();`;

const DEFAULT_OVERLAY_OPTIONS: SociaBuzzOverlayOptions = {
  colorName: '#ff007f',
  alphaName: 1,
  colorNote: '#ffffff',
  alphaNote: 1,
  colorFrom: '#ffffff',
  alphaFrom: 1,
  mediashareActive: true,
  mediashareTTS: true,
  font: '',
  mediashareNSFW: false,
  mediaSharePricePerSecond: 100,
  mediaShareMaxSeconds: 300,
  mediaShareMinimumAmount: 100,
  customized: { name: false, note: false, from: false, font: false },
};

function parseOverlayColor(value: string | null, fallback: string): string {
  return value && /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value) ? value : fallback;
}

function parseOverlayAlpha(value: string | null, fallback: number): number {
  if (value === null || value.trim() === '') return fallback;
  const alpha = Number(value);
  return Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : fallback;
}

function parseOverlayToggle(value: string | null, fallback: boolean): boolean {
  if (value === null) return fallback;
  return value === '1' || value.toLowerCase() === 'true';
}

function parsePositiveOption(value: string | null, fallback: number, maximum: number): number {
  if (value === null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

function readSociaBuzzOverlayOptions(): SociaBuzzOverlayOptions {
  if (typeof window === 'undefined') return DEFAULT_OVERLAY_OPTIONS;
  const params = new URLSearchParams(window.location.search);
  const font = params.get('font')?.trim() ?? '';
  const validFont = /^[A-Za-z0-9 +_-]{1,50}:[1-9]00$/.test(font);
  return {
    colorName: parseOverlayColor(params.get('colorName'), DEFAULT_OVERLAY_OPTIONS.colorName),
    alphaName: parseOverlayAlpha(params.get('alphaName'), DEFAULT_OVERLAY_OPTIONS.alphaName),
    colorNote: parseOverlayColor(params.get('colorNote'), DEFAULT_OVERLAY_OPTIONS.colorNote),
    alphaNote: parseOverlayAlpha(params.get('alphaNote'), DEFAULT_OVERLAY_OPTIONS.alphaNote),
    colorFrom: parseOverlayColor(params.get('colorFrom'), DEFAULT_OVERLAY_OPTIONS.colorFrom),
    alphaFrom: parseOverlayAlpha(params.get('alphaFrom'), DEFAULT_OVERLAY_OPTIONS.alphaFrom),
    mediashareActive: parseOverlayToggle(params.get('mediashareActive'), DEFAULT_OVERLAY_OPTIONS.mediashareActive),
    mediashareTTS: parseOverlayToggle(params.get('mediashareTTS'), DEFAULT_OVERLAY_OPTIONS.mediashareTTS),
    font: validFont ? font : '',
    mediashareNSFW: parseOverlayToggle(params.get('mediashareNSFW'), DEFAULT_OVERLAY_OPTIONS.mediashareNSFW),
    mediaSharePricePerSecond: parsePositiveOption(
      params.get('mediasharePricePerSecond'),
      DEFAULT_OVERLAY_OPTIONS.mediaSharePricePerSecond,
      1_000_000,
    ),
    mediaShareMaxSeconds: parsePositiveOption(
      params.get('mediashareMaxSeconds'),
      DEFAULT_OVERLAY_OPTIONS.mediaShareMaxSeconds,
      3600,
    ),
    mediaShareMinimumAmount: parsePositiveOption(
      params.get('mediashareMinimumAmount'),
      DEFAULT_OVERLAY_OPTIONS.mediaShareMinimumAmount,
      1_000_000_000,
    ),
    customized: {
      name: params.has('colorName') || params.has('alphaName'),
      note: params.has('colorNote') || params.has('alphaNote'),
      from: params.has('colorFrom') || params.has('alphaFrom'),
      font: validFont,
    },
  };
}

function overlayColor(color: string, alpha: number): string {
  const hex = color.slice(1);
  const expanded = hex.length === 3 ? [...hex].map(digit => digit + digit).join('') : hex;
  const [red, green, blue] = [0, 2, 4].map(index => Number.parseInt(expanded.slice(index, index + 2), 16));
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);
}

function renderHtml(template: string, alert: AlertData) {
  return template.replace(/\{\{?\s*(supporter|amount|message|mediaUrl|mediaMarkup|fromText|from_text)\s*\}\}?/g, (_match, key: string) => {
    if (key === 'mediaMarkup') return '<div class="custom-media"></div>';
    const safeKey = key === 'from_text' ? 'fromText' : key;
    const value = alert[safeKey as keyof AlertData] ?? (safeKey === 'fromText' ? 'mengirim' : '');
    return escapeHtml(String(value));
  });
}

function createDocument(
  html: string,
  css: string,
  javascript: string,
  alert: AlertData,
  soundUrl: string,
  defaultMediaUrl: string,
  customMediaWidth: number,
  customMediaHeight: number,
  mediaShareWidth: number,
  mediaShareHeight: number,
  overlayOptions: SociaBuzzOverlayOptions,
) {
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const safeSoundValue = JSON.stringify(soundUrl)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const resolvedJavascript = javascript.replace(/\{\{\s*sound\s*\}\}/g, safeSoundValue);
  const safeJavascript = resolvedJavascript.replace(/<\/script/gi, '<\\/script');
  const safeRawData = JSON.stringify({
    ...(alert.raw ?? {}),
    amount: alert.amount,
    supporter: alert.supporter,
    message: alert.message,
    mediaUrl: alert.mediaUrl,
    shareUrl: alert.shareUrl ?? '',
    isNsfw: alert.isNsfw === true,
    soundUrl: alert.soundUrl ?? null,
    fromText: alert.fromText ?? 'mengirim',
    sound: soundUrl,
    frameNonce: alert.frameNonce ?? '',
    defaultMediaUrl,
    customMediaWidth,
    customMediaHeight,
    mediaShareWidth,
    mediaShareHeight,
    overlayOptions,
    payload: alert.raw?.payload ?? null,
  })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const fontMatch = /^([A-Za-z0-9 +_-]{1,50}):([1-9]00)$/.exec(overlayOptions.font);
  const fontFamily = fontMatch ? fontMatch[1] : '';
  const fontWeight = fontMatch ? fontMatch[2] : '';
  const fontLink = fontFamily
    ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${new URLSearchParams({
        family: `${fontFamily}:wght@${fontWeight}`,
        display: 'swap',
      })}">`
    : '';
  const themeStyle = `<style>
    ${overlayOptions.customized.name ? `.user,#sender{color:${overlayColor(overlayOptions.colorName, overlayOptions.alphaName)}!important}` : ''}
    ${overlayOptions.customized.note ? `.cyber-msg,.message,#message{color:${overlayColor(overlayOptions.colorNote, overlayOptions.alphaNote)}!important}` : ''}
    ${overlayOptions.customized.from ? `.action,.dari,#from{color:${overlayColor(overlayOptions.colorFrom, overlayOptions.alphaFrom)}!important}` : ''}
    ${fontFamily ? `html,body,.cyber-alert,.cyber-card,.cyber-header,.badge,.action,.user,.cyber-msg{font-family:'${fontFamily}',sans-serif!important;font-weight:${fontWeight}!important}` : ''}
  </style>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data: blob:; media-src https: data: blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; script-src 'unsafe-inline' https://www.youtube.com; connect-src https://www.youtube.com https://youtube.com https://*.youtube.com https://youtubei.googleapis.com https://*.googlevideo.com https://*.ytimg.com https://www.tiktok.com https://*.tiktok.com https://*.tiktokcdn.com https://www.instagram.com https://*.instagram.com https://*.cdninstagram.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com; object-src 'none'; form-action 'none'; base-uri 'none'">
    ${fontLink}<style>${safeCss}</style>${themeStyle}<style>
    </style></head><body>${html}
    <script>window.sociabuzz = ${safeRawData}; window.sociabuzzData = window.sociabuzz;</script>
    <script>(() => {
      const originalPlay = HTMLMediaElement.prototype.play;
      const trackedAudios = new Set();
      const queuedAudioPlays = [];
      let soundStopped = false;
      let soundPlaybackEnabled = false;
      let soundSequence = 0;
      const playTrackedAudio = (audio, args) => {
        if (soundStopped) return Promise.reject(new DOMException('Donation sound fallback started.', 'AbortError'));
        trackedAudios.add(audio);
        const soundId = Date.now().toString() + '-' + (++soundSequence);
        window.parent.postMessage({ type: 'sociabuzz:sound-start', soundId }, '*');
        let settled = false;
        const finish = (played) => {
          if (settled) return;
          settled = true;
          trackedAudios.delete(audio);
          window.parent.postMessage({ type: 'sociabuzz:sound-end', soundId, played }, '*');
        };
        let playback;
        try {
          playback = originalPlay.apply(audio, args);
        } catch (error) {
          finish(false);
          throw error;
        }
        audio.addEventListener('ended', () => finish(true), { once: true });
        audio.addEventListener('error', () => finish(false), { once: true });
        audio.addEventListener('pause', () => finish(false), { once: true });
        playback.then(
          () => window.parent.postMessage({ type: 'sociabuzz:sound-ready', soundId }, '*'),
          () => finish(false)
        );
        return playback;
      };
      HTMLMediaElement.prototype.play = function(...args) {
        if (!(this instanceof HTMLAudioElement)) return originalPlay.apply(this, args);
        if (soundStopped) return Promise.reject(new DOMException('Donation sound fallback started.', 'AbortError'));
        if (soundPlaybackEnabled) return playTrackedAudio(this, args);
        return new Promise((resolve, reject) => {
          queuedAudioPlays.push({ audio: this, args, resolve, reject });
        });
      };
      window.addEventListener('message', event => {
        if (event.source !== window.parent) return;
        if (event.data?.type === 'sociabuzz:sound-play') {
          soundPlaybackEnabled = true;
          queuedAudioPlays.splice(0).forEach(({ audio, args, resolve, reject }) => {
            playTrackedAudio(audio, args).then(resolve, reject);
          });
        } else if (event.data?.type === 'sociabuzz:sound-stop') {
          soundStopped = true;
          queuedAudioPlays.splice(0).forEach(({ reject }) => {
            reject(new DOMException('Donation sound stopped.', 'AbortError'));
          });
          trackedAudios.forEach(audio => audio.pause());
        }
      });
    })();</script>
    <script>${safeJavascript}</script>
    <script>${SHARE_MEDIA_BRIDGE}</script></body></html>`;
}

export default function SociabuzzPage() {
  const [config, setConfig] = useState<AlertConfig>({
    mode: 'default',
    html: DEFAULT_HTML,
    css: DEFAULT_CSS,
    javascript: '',
    durationMs: 8000,
    useCustomSound: false,
    customSoundUrl: '',
    mediaShareSoundUrl: '',
    mediaShareTTS: true,
    mediaShareSequence: DEFAULT_MEDIA_SHARE_SEQUENCE,
    defaultMediaUrl: '',
    customMediaWidth: 220,
    customMediaHeight: 180,
    mediaShareWidth: 560,
    mediaShareHeight: 315,
    ttsVoice: 'browser:default',
    ttsRate: 1,
    ttsPitch: 1,
    webhookTokenConfigured: false,
  });
  const [alert, setAlert] = useState<AlertData | null>(null);
  const [visible, setVisible] = useState(false);
  const [sharePlayerOverlay, setSharePlayerOverlay] = useState<SharePlayerOverlay | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'alert' | 'mediaShare'>('alert');
  const [webhookToken, setWebhookToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [webhookLogs, setWebhookLogs] = useState<WebhookLog[]>([]);
  const [loadingWebhookLogs, setLoadingWebhookLogs] = useState(false);
  const [replayingWebhookLogId, setReplayingWebhookLogId] = useState<string | null>(null);
  const [replayedWebhookLogId, setReplayedWebhookLogId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [testError, setTestError] = useState('');
  const [testingAlert, setTestingAlert] = useState<'regular' | 'mediaShare' | null>(null);
  const [uploadingCustomSound, setUploadingCustomSound] = useState(false);
  const [audioStatus, setAudioStatus] = useState<AudioStatus>('locked');
  const [audioProgress, setAudioProgress] = useState<number | null>(null);
  const [sharePlaybackDurationMs, setSharePlaybackDurationMs] = useState<number | null>(null);
  const [sharePlaybackRemainingMs, setSharePlaybackRemainingMs] = useState<number | null>(null);
  const [audioStatusMessage, setAudioStatusMessage] = useState('Mencoba mengaktifkan suara otomatis...');
  const [responsiveVoices, setResponsiveVoices] = useState<ResponsiveVoiceOption[]>([]);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [responsiveVoiceConfigured, setResponsiveVoiceConfigured] = useState(false);
  const [loadingTtsVoices, setLoadingTtsVoices] = useState(false);
  const [ttsVoiceError, setTtsVoiceError] = useState('');
  const [ttsVoiceSearch, setTtsVoiceSearch] = useState('');
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const alertFrameRef = useRef<HTMLIFrameElement>(null);
  const alertFrameReadyRef = useRef<(() => void) | null>(null);
  const alertFrameNonceRef = useRef<string | null>(null);
  const sharePlaybackStartedRef = useRef<(() => void) | null>(null);
  const sharePlaybackEndedRef = useRef<(() => void) | null>(null);
  const sharePlaybackReadyRef = useRef<(() => void) | null>(null);
  const pendingSociaBuzzSharesRef = useRef<SociaBuzzShareCandidate[]>([]);
  const shareMediaWaiterRef = useRef<((candidate: SociaBuzzShareCandidate) => boolean) | null>(null);
  const customSoundInputRef = useRef<HTMLInputElement>(null);
  const mediaShareSoundInputRef = useRef<HTMLInputElement>(null);
  const configRef = useRef(config);
  const audioUnlockedRef = useRef(false);
  const alertQueueRef = useRef<AlertData[]>([]);
  const processingAlertRef = useRef(false);
  const processAlertQueueRef = useRef<() => void>(() => {});
  const alertTimerRef = useRef<number | null>(null);
  const scriptSoundTrackerRef = useRef<{
    started: boolean;
    completedSuccessfully: boolean;
    pendingSoundIds: Set<string>;
    completionTimeout: number | null;
    resolve: (played: boolean) => void;
    startTimeout: number;
    playbackTimeout: number;
  } | null>(null);
  const callbackUrl = webhookToken.trim()
    ? `${CALLBACK_URL}?token=${encodeURIComponent(webhookToken.trim())}`
    : CALLBACK_URL;
  const displayedCallbackUrl = webhookToken.trim()
    ? `${CALLBACK_URL}?token=********`
    : CALLBACK_URL;

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const notifyShareMediaStarted = useCallback(() => {
    sharePlaybackStartedRef.current?.();
  }, []);
  const notifyShareMediaEnded = useCallback(() => {
    sharePlaybackEndedRef.current?.();
  }, []);

  const waitForSociaBuzzShare = useCallback((currentAlert: AlertData) => {
    const pending = pendingSociaBuzzSharesRef.current;
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      if (matchesSociaBuzzShareToAlert(pending[index], currentAlert)) {
        return Promise.resolve(pending.splice(index, 1)[0]);
      }
    }

    return new Promise<SociaBuzzShareCandidate | null>(resolve => {
      let timeout = 0;
      const waiter = (candidate: SociaBuzzShareCandidate) => {
        if (!matchesSociaBuzzShareToAlert(candidate, currentAlert)) return false;
        window.clearTimeout(timeout);
        shareMediaWaiterRef.current = null;
        resolve(candidate);
        return true;
      };
      shareMediaWaiterRef.current = waiter;
      timeout = window.setTimeout(() => {
        if (shareMediaWaiterRef.current === waiter) shareMediaWaiterRef.current = null;
        resolve(null);
      }, 5000);
    });
  }, []);

  useEffect(() => {
    const profileId = readSociaBuzzMediaShareProfileId();
    const clientId = `${profileId}_mediashare`;
    const realtime = new Realtime({
      authUrl: `${window.location.origin}/api/sociabuzz/ably-auth?profileId=${encodeURIComponent(profileId)}`,
      authParams: { clientId },
    });
    const channel = realtime.channels.get(profileId);
    const handleShareMessage = (message: InboundMessage) => {
      if (
        message.name === 'mediashare_control.pause' ||
        message.name === 'mediashare_control.play' ||
        message.name === 'mediashare_control.mute' ||
        message.name === 'mediashare_control.refresh'
      ) return;

      let payload: unknown = message.data;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch (parseError) {
          console.error('[SociaBuzz] Could not parse MediaShare realtime event:', parseError);
          return;
        }
      }
      const candidate = getSociaBuzzShareCandidate(payload, message.name);
      if (!candidate) return;

      const waiter = shareMediaWaiterRef.current;
      if (waiter?.(candidate)) return;
      pendingSociaBuzzSharesRef.current = [
        ...pendingSociaBuzzSharesRef.current.filter(item => Date.now() - item.receivedAt <= 15000),
        candidate,
      ].slice(-20);
    };

    void channel.subscribe(handleShareMessage).catch(error => {
      console.error('[SociaBuzz] MediaShare realtime subscription failed:', error);
    });

    return () => {
      channel.unsubscribe(handleShareMessage);
      realtime.close();
    };
  }, []);

  useEffect(() => {
    const handleSharePlayerEvent = (event: MessageEvent) => {
      if (event.source !== alertFrameRef.current?.contentWindow || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'sociabuzz:alert-ready') {
        if (event.data.frameNonce === alertFrameNonceRef.current) alertFrameReadyRef.current?.();
        return;
      }
      if (event.data.type === 'sociabuzz:share-player-started') notifyShareMediaStarted();
      if (event.data.type === 'sociabuzz:share-player-unavailable') notifyShareMediaEnded();
      const isPrepare = event.data.type === 'sociabuzz:share-player-prepare';
      const isPlay = event.data.type === 'sociabuzz:share-player-play';
      const isPosition = event.data.type === 'sociabuzz:share-player-position';
      if ((!isPrepare && !isPlay && !isPosition) ||
          typeof event.data.shareUrl !== 'string') return;
      const overlayOptions = readSociaBuzzOverlayOptions();
      if (!overlayOptions.mediashareActive || (alert?.isNsfw === true && !overlayOptions.mediashareNSFW)) return;
      const startSeconds = Number(event.data.startSeconds) || 0;
      const embedUrl = getSharePlayerEmbedUrl(event.data.shareUrl, startSeconds);
      const rect = event.data.rect;
      const viewport = event.data.viewport;
      if (!embedUrl) {
        notifyShareMediaEnded();
        return;
      }
      if (!rect || !['left', 'top', 'width', 'height'].every(key =>
        typeof rect[key] === 'number' && Number.isFinite(rect[key])
      ) || rect.width <= 0 || rect.height <= 0 ||
          !viewport || typeof viewport.width !== 'number' || !Number.isFinite(viewport.width) || viewport.width <= 0 ||
          typeof viewport.height !== 'number' || !Number.isFinite(viewport.height) || viewport.height <= 0) return;
      const alertFrame = alertFrameRef.current;
      if (!alertFrame) return;
      const frameRect = alertFrame.getBoundingClientRect();
      const scaleX = frameRect.width / viewport.width;
      const scaleY = frameRect.height / viewport.height;
      const slotLeft = frameRect.left + rect.left * scaleX;
      const slotTop = frameRect.top + rect.top * scaleY;
      const slotWidth = rect.width * scaleX;
      const slotHeight = rect.height * scaleY;
      if (isPosition) {
        setSharePlayerOverlay(current => current
          ? { ...current, left: slotLeft, top: slotTop, width: slotWidth, height: slotHeight }
          : current);
        return;
      }
      setSharePlayerOverlay({
        url: event.data.shareUrl,
        startSeconds,
        left: slotLeft,
        top: slotTop,
        width: slotWidth,
        height: slotHeight,
        playing: isPlay,
      });
      if (isPlay) sharePlaybackReadyRef.current?.();
    };
    window.addEventListener('message', handleSharePlayerEvent);
    return () => window.removeEventListener('message', handleSharePlayerEvent);
  }, [alert?.isNsfw, notifyShareMediaEnded, notifyShareMediaStarted]);

  const getAudioContext = useCallback(() => {
    if (!audioContextRef.current) audioContextRef.current = new AudioContext();
    return audioContextRef.current;
  }, []);

  const unlockAudio = useCallback(() => {
    try {
      void getAudioContext().resume()
        .then(() => {
          const context = audioContextRef.current;
          if (context) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            gain.gain.value = 0;
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start();
            oscillator.stop(context.currentTime + 0.05);
          }
          audioUnlockedRef.current = true;
          setAudioStatus('ready');
          setAudioStatusMessage('Audio siap');
          processAlertQueueRef.current();
        })
        .catch((audioError: unknown) => {
          if (audioError instanceof DOMException && audioError.name === 'NotAllowedError') {
            setAudioStatus('locked');
            setAudioStatusMessage('Browser menunggu sentuhan pertama untuk mengizinkan audio');
            return;
          }
          console.error('[SociaBuzz] Audio could not be enabled:', audioError);
          setAudioStatus('error');
          setAudioStatusMessage('Audio gagal diaktifkan — sentuh layar untuk mencoba lagi');
        });
    } catch (audioError) {
      console.error('[SociaBuzz] Audio could not be initialized:', audioError);
      setAudioStatus('error');
      setAudioStatusMessage('Audio gagal diaktifkan — sentuh layar untuk mencoba lagi');
    }
  }, [getAudioContext]);

  useEffect(() => {
    const unlockFromGesture = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-audio-unlock]')) return;
      unlockAudio();
    };

    unlockAudio();
    document.addEventListener('pointerdown', unlockFromGesture, { capture: true, once: true });
    document.addEventListener('keydown', unlockFromGesture, { capture: true, once: true });
    return () => {
      document.removeEventListener('pointerdown', unlockFromGesture, true);
      document.removeEventListener('keydown', unlockFromGesture, true);
    };
  }, [unlockAudio]);

  const playDefaultAlertSound = useCallback(async () => {
    const context = getAudioContext();
    if (context.state !== 'running') await context.resume();

    const notes = [880, 1174.66, 1567.98];
    const startAt = context.currentTime;
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const noteStart = startAt + index * 0.13;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.18, noteStart + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.38);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + 0.4);
    });
    await new Promise(resolve => window.setTimeout(resolve, 650));
  }, [getAudioContext]);

  const playFallbackDonationSound = useCallback(async () => {
    setAudioStatus('checking');
    setAudioStatusMessage('Suara donasi tidak siap — memutar suara fallback...');
    try {
      await playDefaultAlertSound();
      setAudioStatus('playing');
      setAudioStatusMessage('Suara fallback selesai');
      return true;
    } catch (audioError) {
      console.error('[SociaBuzz] Fallback donation sound failed:', audioError);
      setAudioStatus('error');
      setAudioStatusMessage('Suara donasi dan suara fallback gagal diputar');
      return false;
    }
  }, [playDefaultAlertSound]);

  const prepareAlertAudio = useCallback((url: string) => new Promise<HTMLAudioElement>((resolve, reject) => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = 1;
    audioRef.current = audio;
    setAudioStatus('checking');
    setAudioProgress(0);
    setAudioStatusMessage('Memeriksa dan memuat suara donasi...');

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timeout);
      audio.removeEventListener('canplay', onReady);
      audio.removeEventListener('canplaythrough', onReady);
      audio.removeEventListener('progress', updateProgress);
      audio.removeEventListener('error', onError);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) {
        if (audioRef.current === audio) audioRef.current = null;
        audio.src = '';
        reject(error);
      } else {
        resolve(audio);
      }
    };
    const onReady = () => {
      if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        updateProgress();
        finish();
      }
    };
    const updateProgress = () => {
      const duration = audio.duration;
      const bufferedEnd = audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0;
      if (Number.isFinite(duration) && duration > 0) {
        setAudioProgress(Math.min(99, Math.round((bufferedEnd / duration) * 100)));
      } else {
        setAudioProgress(null);
      }
    };
    const onError = () => finish(new Error(`Browser gagal memuat file suara (${audio.error?.message || 'format atau URL tidak didukung'}).`));
    const timeout = window.setTimeout(() => finish(new Error('Pemeriksaan suara timeout setelah 20 detik. Periksa URL dan koneksi file audio.')), 20000);

    audio.addEventListener('canplay', onReady);
    audio.addEventListener('canplaythrough', onReady);
    audio.addEventListener('progress', updateProgress);
    audio.addEventListener('error', onError);
    audio.src = url;
    audio.load();
    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) onReady();
  }), []);

  const playPreparedAudio = useCallback((audio: HTMLAudioElement) => new Promise<boolean>(resolve => {
    let settled = false;
    const finish = (playedToEnd: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      audio.removeEventListener('timeupdate', updateProgress);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      if (audioRef.current === audio) audioRef.current = null;
      setAudioProgress(null);
      resolve(playedToEnd);
    };
    const onError = () => {
      console.error('[SociaBuzz] Donation sound failed during playback:', audio.error?.message || 'Unknown audio error');
      setAudioStatus('error');
      setAudioStatusMessage('Suara gagal diputar — periksa file audio');
      finish(false);
    };
    const onEnded = () => finish(true);
    const updateProgress = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioProgress(Math.min(100, Math.round((audio.currentTime / audio.duration) * 100)));
      }
    };
    const timeout = window.setTimeout(() => {
      console.error('[SociaBuzz] Donation sound playback timed out; stopping audio.');
      audio.pause();
      setAudioStatus('error');
      setAudioStatusMessage('Suara berhenti karena melewati batas playback');
      finish(false);
    }, 120000);
    audio.addEventListener('timeupdate', updateProgress);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    setAudioStatus('playing');
    setAudioStatusMessage('Suara donasi sedang diputar');
    setAudioProgress(0);
    void audio.play().then(() => {
      audioUnlockedRef.current = true;
    }).catch((audioError: unknown) => {
      console.error('[SociaBuzz] Donation sound playback was rejected:', audioError);
      setAudioStatus('error');
      setAudioStatusMessage('Suara gagal diputar; klik ikon audio untuk mengaktifkan');
      finish(false);
    });
  }), []);

  const processAlertQueue = useCallback(async () => {
    if (processingAlertRef.current || alertQueueRef.current.length === 0) return;

    processingAlertRef.current = true;
    const nextAlert = alertQueueRef.current.shift()!;
    const currentConfig = configRef.current;
    const overlayOptions = readSociaBuzzOverlayOptions();
    const scriptHandlesSound = currentConfig.mode === 'custom' && /\{\{\s*sound\s*\}\}/.test(currentConfig.javascript);
    const scriptSoundSelected = scriptHandlesSound && currentConfig.useCustomSound && Boolean(currentConfig.customSoundUrl);
    const initialShareUrl = nextAlert.shareUrl || findSupportedShareUrl(nextAlert.raw);
    const normalizedInitialShareUrl = initialShareUrl
      ? normalizeSupportedShareUrl(initialShareUrl)
      : null;
    const shareCandidatePromise = normalizedInitialShareUrl
      ? Promise.resolve({ shareUrl: normalizedInitialShareUrl, startSeconds: 0 })
      : overlayOptions.mediashareActive
        ? waitForSociaBuzzShare(nextAlert)
        : Promise.resolve(null);
    const mediaAudioUrl = /\.(mp3|wav|ogg|m4a|aac|mp4|webm|m4v|mov)(?:$|[?#])/i.test(nextAlert.mediaUrl)
      ? nextAlert.mediaUrl
      : undefined;
    const regularSoundUrl = scriptHandlesSound
      ? undefined
      : currentConfig.useCustomSound
        ? currentConfig.customSoundUrl
        : nextAlert.soundUrl || mediaAudioUrl;
    const soundUrlPromise = shareCandidatePromise.then(candidate =>
      candidate && !scriptHandlesSound && currentConfig.mediaShareSoundUrl
        ? currentConfig.mediaShareSoundUrl
        : regularSoundUrl,
    );
    const startScriptSoundPlayback = () => scriptSoundSelected
      ? new Promise<boolean>(resolve => {
          const finish = (played: boolean) => {
            const tracker = scriptSoundTrackerRef.current;
            if (!tracker) return;
            window.clearTimeout(tracker.startTimeout);
            window.clearTimeout(tracker.playbackTimeout);
            if (tracker.completionTimeout !== null) window.clearTimeout(tracker.completionTimeout);
            scriptSoundTrackerRef.current = null;
            alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:sound-stop' }, '*');
            resolve(played);
          };
          const startTimeout = window.setTimeout(() => finish(false), 15000);
          const playbackTimeout = window.setTimeout(() => finish(false), 60000);
          scriptSoundTrackerRef.current = {
            started: false,
            completedSuccessfully: false,
            pendingSoundIds: new Set(),
            completionTimeout: null,
            resolve: finish,
            startTimeout,
            playbackTimeout,
          };
        })
      : Promise.resolve(true);
    const preparedAudioPromise = soundUrlPromise.then(soundUrl => soundUrl
      ? prepareAlertAudio(soundUrl).then(audio => audio).catch(audioError => {
          console.error('[SociaBuzz] Donation sound could not be prepared:', audioError);
          setAudioStatus('error');
          setAudioStatusMessage(audioError instanceof Error ? audioError.message : 'File suara gagal dimuat');
          return null;
        })
      : null);
    let soundFailed = false;

    const frameNonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    alertFrameNonceRef.current = frameNonce;
    const alertFrameReady = new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        if (alertFrameReadyRef.current === markReady) alertFrameReadyRef.current = null;
        reject(new Error('Alert iframe tidak siap untuk menerima perintah playback.'));
      }, 10000);
      const markReady = () => {
        window.clearTimeout(timeout);
        alertFrameReadyRef.current = null;
        resolve();
      };
      alertFrameReadyRef.current = markReady;
    });
    setAlert({ ...nextAlert, frameNonce });
    setVisible(true);

    try {
      await alertFrameReady;
      const minimumVisibleTime = new Promise<void>(resolve => {
        alertTimerRef.current = window.setTimeout(() => {
          alertTimerRef.current = null;
          resolve();
        }, currentConfig.durationMs);
      });
      const template = currentConfig.mode === 'custom' ? currentConfig.html : DEFAULT_HTML;
      const actionHtml = /<[^>]*class=["'][^"']*\baction\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(template)?.[1] ?? '';
      const actionText = actionHtml && !/\{\{?[^{}]+\}\}?/.test(actionHtml)
        ? actionHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').trim()
        : nextAlert.fromText || 'mengirim';
      const speechText = buildSociaBuzzSpeechText(nextAlert.amount, actionText, nextAlert.supporter, nextAlert.message);
      const playNotificationSound = async () => {
        const soundUrl = await soundUrlPromise;
        let soundPlayback: Promise<void>;
        if (soundUrl) {
          alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:sound-play' }, '*');
          soundPlayback = preparedAudioPromise.then(async preparedAudio => {
            if (!preparedAudio) {
              soundFailed = !(await playFallbackDonationSound());
              return;
            }
            setAudioStatus('ready');
            setAudioStatusMessage('Suara siap — notifikasi sedang tampil');
            const playedToEnd = await playPreparedAudio(preparedAudio);
            if (!playedToEnd) soundFailed = !(await playFallbackDonationSound());
          });
        } else if (scriptSoundSelected) {
          setAudioStatus('checking');
          setAudioStatusMessage('Memuat suara custom dari JavaScript...');
          const scriptSoundPlayback = startScriptSoundPlayback();
          alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:sound-play' }, '*');
          soundPlayback = scriptSoundPlayback.then(async played => {
            if (!played) soundFailed = !(await playFallbackDonationSound());
          });
        } else if (!currentConfig.useCustomSound && !scriptHandlesSound) {
          alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:sound-play' }, '*');
          setAudioStatus('playing');
          setAudioStatusMessage('Suara donasi sedang diputar');
          setAudioProgress(0);
          soundPlayback = playDefaultAlertSound()
            .then(() => {
              soundFailed = false;
            })
            .catch((audioError: unknown) => {
              console.error('[SociaBuzz] Default donation sound failed:', audioError);
              soundFailed = true;
              setAudioStatus('error');
              setAudioStatusMessage('Audio gagal diputar — klik ikon audio untuk mencoba lagi');
            })
            .finally(() => setAudioProgress(null));
        } else {
          alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:sound-play' }, '*');
          soundPlayback = currentConfig.useCustomSound
            ? playFallbackDonationSound().then(fallbackPlayed => {
                soundFailed = !fallbackPlayed;
              })
            : Promise.resolve();
        }

        await soundPlayback;
      };
      const playNotificationTts = async (isMediaShare: boolean) => {
        const shareCandidate = await shareCandidatePromise;
        if (
          (shareCandidate && !overlayOptions.mediashareTTS) ||
          (isMediaShare && !currentConfig.mediaShareTTS) ||
          !speechText
        ) return;
        setAudioStatus('speaking');
        setAudioStatusMessage('Membacakan notifikasi donasi...');
        try {
          const voice = await speakSociaBuzzAlert(
            speechText,
            currentConfig.ttsVoice || 'browser:default',
            currentConfig.ttsRate ?? 1,
            currentConfig.ttsPitch ?? 1,
          );
          setAudioStatusMessage(`TTS selesai (${voice})`);
        } catch (speechError) {
          soundFailed = true;
          console.error('[SociaBuzz] Donation TTS failed:', speechError);
          setAudioStatus('error');
          setAudioStatusMessage('TTS gagal — periksa izin suara browser');
        }
      };
      const playShareMedia = (
        candidate: Pick<SociaBuzzShareCandidate, 'shareUrl' | 'startSeconds'>,
        playbackDurationMs: number,
      ) => {
        setSharePlaybackDurationMs(playbackDurationMs);
        setSharePlaybackRemainingMs(null);
        const playerMessage = {
          shareUrl: candidate.shareUrl,
          startSeconds: candidate.startSeconds,
        };
        alertFrameRef.current?.contentWindow?.postMessage({
          type: 'sociabuzz:share-player-prepare',
          ...playerMessage,
        }, '*');
        return new Promise<void>(resolve => {
          const timers: { geometry?: number; startup?: number; duration?: number; countdown?: number } = {};
          let settled = false;
          let playbackStartedAt: number | null = null;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (timers.geometry !== undefined) window.clearTimeout(timers.geometry);
            if (timers.duration !== undefined) window.clearTimeout(timers.duration);
            if (timers.startup !== undefined) window.clearTimeout(timers.startup);
            if (timers.countdown !== undefined) window.clearInterval(timers.countdown);
            if (sharePlaybackStartedRef.current === beginPlaybackWindow) sharePlaybackStartedRef.current = null;
            if (sharePlaybackEndedRef.current === finish) sharePlaybackEndedRef.current = null;
            if (sharePlaybackReadyRef.current === startPlayerStartupTimeout) sharePlaybackReadyRef.current = null;
            setSharePlayerOverlay(null);
            setSharePlaybackDurationMs(null);
            setSharePlaybackRemainingMs(null);
            resolve();
          };
          const startPlayerStartupTimeout = () => {
            if (settled || timers.startup !== undefined) return;
            if (timers.geometry !== undefined) window.clearTimeout(timers.geometry);
            timers.geometry = undefined;
            timers.startup = window.setTimeout(() => {
              console.warn('[SociaBuzz] MediaShare player did not report playback start within 20 seconds.');
              finish();
            }, 20000);
          };
          const beginPlaybackWindow = () => {
            if (settled || timers.duration !== undefined) return;
            if (timers.startup !== undefined) window.clearTimeout(timers.startup);
            playbackStartedAt = Date.now();
            setSharePlaybackRemainingMs(playbackDurationMs);
            timers.duration = window.setTimeout(finish, playbackDurationMs);
            timers.countdown = window.setInterval(() => {
              if (playbackStartedAt === null) return;
              setSharePlaybackRemainingMs(Math.max(0, playbackDurationMs - (Date.now() - playbackStartedAt)));
            }, 1000);
          };
          sharePlaybackStartedRef.current = beginPlaybackWindow;
          sharePlaybackEndedRef.current = finish;
          sharePlaybackReadyRef.current = startPlayerStartupTimeout;
          timers.geometry = window.setTimeout(() => {
            console.warn('[SociaBuzz] MediaShare slot did not become measurable within 30 seconds.');
            finish();
          }, 30000);
          alertFrameRef.current?.contentWindow?.postMessage({
            type: 'sociabuzz:share-player-play',
            ...playerMessage,
          }, '*');
        });
      };
      const shareCandidate = await shareCandidatePromise;
      const mediaShareAllowed = shareCandidate && overlayOptions.mediashareActive &&
        !(nextAlert.isNsfw === true && !overlayOptions.mediashareNSFW);
      let playbackDurationMs: number | null = null;
      if (mediaShareAllowed && shareCandidate) {
        try {
          const currencyCode = getMediaShareCurrencyCode(nextAlert.amount);
          const exchangeRates = currencyCode && currencyCode !== 'IDR'
            ? await loadSociaBuzzIdrRates()
            : { IDR: 1 };
          playbackDurationMs = getMediaShareDurationMs(
            nextAlert.amount,
            overlayOptions.mediaSharePricePerSecond,
            overlayOptions.mediaShareMaxSeconds,
            overlayOptions.mediaShareMinimumAmount,
            exchangeRates,
          );
        } catch (currencyError) {
          soundFailed = true;
          console.error('[SociaBuzz] MediaShare currency conversion failed:', currencyError);
          setAudioStatus('error');
          setAudioStatusMessage('Kurs mata uang gagal dimuat; MediaShare tidak diputar');
        }
      }
      const isMediaShare = Boolean(shareCandidate && playbackDurationMs !== null);
      const playbackSequence = async () => {
        if (!isMediaShare || !shareCandidate || playbackDurationMs === null) {
          await playNotificationSound();
          await playNotificationTts(false);
          return;
        }

        for (const step of currentConfig.mediaShareSequence) {
          if (step === 'sound') await playNotificationSound();
          if (step === 'tts') await playNotificationTts(true);
          if (step === 'media') await playShareMedia(shareCandidate, playbackDurationMs);
        }
      };
      if (mediaShareAllowed && shareCandidate && playbackDurationMs === null && !soundFailed) {
        console.warn('[SociaBuzz] Shared media IDR amount is below its configured minimum; skipping player.');
      }
      await Promise.all([minimumVisibleTime, playbackSequence()]);
    } catch (queueError) {
      soundFailed = true;
      console.error('[SociaBuzz] Alert playback failed:', queueError);
    } finally {
      if (alertTimerRef.current !== null) {
        window.clearTimeout(alertTimerRef.current);
        alertTimerRef.current = null;
      }
      alertFrameRef.current?.contentWindow?.postMessage({ type: 'sociabuzz:alert-hide' }, '*');
      setSharePlayerOverlay(null);
      setVisible(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current = null;
      }
      setAudioProgress(null);
      if (!soundFailed && audioUnlockedRef.current) {
        setAudioStatus('ready');
        setAudioStatusMessage('Audio siap');
      }
      processingAlertRef.current = false;
      if (alertQueueRef.current.length > 0) void processAlertQueue();
    }
  }, [playDefaultAlertSound, playFallbackDonationSound, playPreparedAudio, prepareAlertAudio, waitForSociaBuzzShare]);

  useEffect(() => {
    processAlertQueueRef.current = () => { void processAlertQueue(); };
  }, [processAlertQueue]);

  useEffect(() => {
    const handleScriptSoundMessage = (event: MessageEvent) => {
      if (event.source !== alertFrameRef.current?.contentWindow || !event.data || typeof event.data !== 'object') return;
      const tracker = scriptSoundTrackerRef.current;
      const soundId = typeof event.data.soundId === 'string' ? event.data.soundId : '';
      if (!tracker || !soundId) return;
      if (event.data.type === 'sociabuzz:sound-start') {
        tracker.started = true;
        window.clearTimeout(tracker.startTimeout);
        if (tracker.completionTimeout !== null) {
          window.clearTimeout(tracker.completionTimeout);
          tracker.completionTimeout = null;
        }
        tracker.pendingSoundIds.add(soundId);
        setAudioStatus('checking');
        setAudioStatusMessage('Menunggu file suara custom dimuat...');
      } else if (event.data.type === 'sociabuzz:sound-ready') {
        setAudioStatus('playing');
        setAudioStatusMessage('Suara donasi custom sedang diputar');
      } else if (event.data.type === 'sociabuzz:sound-end') {
        tracker.pendingSoundIds.delete(soundId);
        tracker.completedSuccessfully ||= event.data.played === true;
        if (!tracker.pendingSoundIds.size) {
          tracker.completionTimeout = window.setTimeout(
            () => tracker.resolve(tracker.completedSuccessfully),
            500,
          );
        }
      }
    };
    window.addEventListener('message', handleScriptSoundMessage);
    return () => window.removeEventListener('message', handleScriptSoundMessage);
  }, []);

  useEffect(() => {
    void fetch('/api/sociabuzz/config')
      .then(async (response) => {
        if (!response.ok) throw new Error('Gagal memuat konfigurasi alert.');
        const data = await response.json();
        configRef.current = data;
        setConfig(data);
      })
      .catch((loadError: unknown) => {
        console.error('[SociaBuzz] Config load failed:', loadError);
        setError(loadError instanceof Error ? loadError.message : 'Gagal memuat konfigurasi.');
      });

    void fetch('/api/auth/me')
      .then((response) => response.json())
      .then((data) => setIsAdmin(Boolean(data?.authenticated && data?.user?.role === 'admin')))
      .catch(() => setIsAdmin(false));

    const source = new EventSource('/api/events');
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type !== 'sociabuzz') return;
        const data = payload.data as Partial<AlertData>;
        const mediaUrl = typeof data.mediaUrl === 'string' ? data.mediaUrl : '';
        const shareUrl = normalizeSupportedShareUrl(typeof data.shareUrl === 'string' ? data.shareUrl : '') ??
          normalizeSupportedShareUrl(mediaUrl) ??
          normalizeSupportedShareUrl(typeof data.soundUrl === 'string' ? data.soundUrl : '') ??
          findSupportedShareUrl(data.raw) ??
          undefined;
        const incomingAlert: AlertData = {
          amount: typeof data.amount === 'string' ? data.amount : '0',
          supporter: typeof data.supporter === 'string' ? data.supporter : 'Supporter',
          message: typeof data.message === 'string' ? data.message : '',
          mediaUrl: shareUrl && normalizeSupportedShareUrl(mediaUrl) === shareUrl ? '' : mediaUrl,
          shareUrl,
          isNsfw: data.isNsfw === true,
          soundUrl: typeof data.soundUrl === 'string' && normalizeSupportedShareUrl(data.soundUrl) !== shareUrl
            ? data.soundUrl
            : undefined,
          fromText: typeof data.fromText === 'string' ? data.fromText : 'mengirim',
          raw: data.raw,
        };
        alertQueueRef.current.push(incomingAlert);
        processAlertQueueRef.current();
      } catch (parseError) {
        console.error('[SociaBuzz] Could not parse incoming event:', parseError);
      }
    };
    source.onerror = (event) => console.warn('[SociaBuzz] Event stream connection issue:', event);
    return () => source.close();
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    let active = true;
    setLoadingTtsVoices(true);
    setTtsVoiceError('');

    const updateBrowserVoices = () => {
      if (active && 'speechSynthesis' in window) {
        setBrowserVoices(window.speechSynthesis.getVoices());
      }
    };
    updateBrowserVoices();
    window.speechSynthesis?.addEventListener('voiceschanged', updateBrowserVoices);

    void fetch('/api/sociabuzz/tts/voices', { cache: 'no-store' })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gagal memuat suara ResponsiveVoice.');
        if (!active) return;
        setResponsiveVoiceConfigured(result.configured === true);
        setResponsiveVoices(Array.isArray(result.voices) ? result.voices : []);
        if (result.error) setTtsVoiceError(result.error);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setTtsVoiceError(loadError instanceof Error ? loadError.message : 'Gagal memuat pilihan suara.');
      })
      .finally(() => {
        if (active) setLoadingTtsVoices(false);
      });

    return () => {
      active = false;
      window.speechSynthesis?.removeEventListener('voiceschanged', updateBrowserVoices);
    };
  }, [settingsOpen]);

  useEffect(() => () => {
    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
    if (scriptSoundTrackerRef.current) {
      window.clearTimeout(scriptSoundTrackerRef.current.startTimeout);
      window.clearTimeout(scriptSoundTrackerRef.current.playbackTimeout);
      if (scriptSoundTrackerRef.current.completionTimeout !== null) {
        window.clearTimeout(scriptSoundTrackerRef.current.completionTimeout);
      }
      scriptSoundTrackerRef.current = null;
    }
    audioRef.current?.pause();
    cancelSociaBuzzSpeech();
    void audioContextRef.current?.close().catch((audioError: unknown) => {
      console.error('[SociaBuzz] Audio context could not be closed:', audioError);
    });
  }, []);

  const previewHtml = useMemo(() => {
    if (!alert) return '';
    const template = config.mode === 'custom' ? config.html : DEFAULT_HTML;
    const css = config.mode === 'custom' ? config.css : DEFAULT_CSS;
    const javascript = config.mode === 'custom' ? config.javascript : '';
    const scriptHandlesSound = config.mode === 'custom' && /\{\{\s*sound\s*\}\}/.test(javascript);
    const selectedSoundUrl = config.useCustomSound ? config.customSoundUrl : '';
    const templateData = config.mode === 'custom' && alert.raw
      ? {
          ...alert,
          supporter: alert.raw.supporter == null ? alert.supporter : String(alert.raw.supporter),
          message: alert.raw.message == null ? alert.message : String(alert.raw.message),
          mediaUrl: alert.raw.mediaUrl == null ? alert.mediaUrl : String(alert.raw.mediaUrl),
          soundUrl: alert.raw.soundUrl == null ? alert.soundUrl : String(alert.raw.soundUrl),
          fromText: alert.raw.fromText == null ? alert.fromText : String(alert.raw.fromText),
        }
      : alert;
    return createDocument(
      renderHtml(template, templateData),
      css,
      javascript,
      alert,
      scriptHandlesSound ? selectedSoundUrl : '',
      config.defaultMediaUrl,
      config.customMediaWidth,
      config.customMediaHeight,
      config.mediaShareWidth,
      config.mediaShareHeight,
      readSociaBuzzOverlayOptions(),
    );
  }, [
    alert,
    config.css,
    config.customMediaHeight,
    config.customMediaWidth,
    config.defaultMediaUrl,
    config.html,
    config.javascript,
    config.mediaShareHeight,
    config.mediaShareWidth,
    config.mode,
    config.useCustomSound,
    config.customSoundUrl,
  ]);

  const copyDefaultToCustom = () => {
    setConfig((current) => ({
      ...current,
      mode: 'custom',
      html: DEFAULT_HTML,
      css: DEFAULT_CSS,
      javascript: '',
    }));
  };

  const saveSettings = useCallback(async () => {
    if (config.useCustomSound && !config.customSoundUrl) {
      setError('Pilih file suara custom sebelum mengaktifkan suara custom.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/sociabuzz/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, webhookToken }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gagal menyimpan pengaturan.');
      setConfig((current) => ({ ...current, webhookTokenConfigured: result.webhookTokenConfigured }));
      setWebhookToken('');
      setSettingsOpen(false);
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  }, [config, webhookToken]);

  const uploadCustomSound = async (file?: File, target: 'alert' | 'mediaShare' = 'alert') => {
    if (!file) return;
    if (!(file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name))) {
      setError('File harus berupa audio (MP3, WAV, OGG, M4A, AAC, atau WebM).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Ukuran file suara maksimal 15 MB.');
      return;
    }

    setUploadingCustomSound(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await fetch('/api/upload', { method: 'POST', body: formData });
      const result = await response.json();
      if (!response.ok || typeof result.url !== 'string') {
        throw new Error(result.error || 'Gagal mengunggah file suara.');
      }
      setConfig(current => target === 'mediaShare'
        ? { ...current, mediaShareSoundUrl: result.url }
        : { ...current, customSoundUrl: result.url });
    } catch (uploadError) {
      console.error('[SociaBuzz] Custom sound upload failed:', uploadError);
      setError(uploadError instanceof Error ? uploadError.message : 'Gagal mengunggah file suara.');
    } finally {
      setUploadingCustomSound(false);
      const input = target === 'mediaShare' ? mediaShareSoundInputRef.current : customSoundInputRef.current;
      if (input) input.value = '';
    }
  };

  const loadWebhookLogs = useCallback(async () => {
    setLoadingWebhookLogs(true);
    try {
      const response = await fetch('/api/sociabuzz/logs', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gagal memuat log webhook.');
      setWebhookLogs(Array.isArray(result.logs) ? result.logs : []);
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : 'Gagal memuat log webhook.');
    } finally {
      setLoadingWebhookLogs(false);
    }
  }, []);

  const replayWebhookLog = async (logId: string) => {
    setReplayingWebhookLogId(logId);
    setReplayedWebhookLogId(null);
    setError('');
    try {
      const response = await fetch('/api/sociabuzz/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gagal memutar ulang alert dari log webhook.');
      setReplayedWebhookLogId(logId);
      setSettingsOpen(false);
      window.setTimeout(() => {
        setReplayedWebhookLogId(current => current === logId ? null : current);
      }, 2500);
    } catch (replayError: unknown) {
      console.error('[SociaBuzz] Webhook log replay failed:', replayError);
      setError(replayError instanceof Error ? replayError.message : 'Gagal memutar ulang alert dari log webhook.');
    } finally {
      setReplayingWebhookLogId(null);
    }
  };

  useEffect(() => {
    if (settingsOpen && isAdmin) void loadWebhookLogs();
  }, [settingsOpen, isAdmin, loadWebhookLogs]);

  const copyCallbackUrl = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (copyError) {
      console.error('[SociaBuzz] Could not copy callback URL:', copyError);
      setError('Gagal menyalin URL callback.');
    }
  };

  const testAlert = async (mediaShare: boolean) => {
    const testType = mediaShare ? 'mediaShare' : 'regular';
    setTestingAlert(testType);
    setTestError('');
    unlockAudio();
    try {
      const response = await fetch(`/api/sociabuzz/test${mediaShare ? '?mediaShare=1' : ''}`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gagal mengirim test alert.');
      setSettingsOpen(false);
    } catch (testAlertError) {
      console.error('[SociaBuzz] Test alert failed:', testAlertError);
      setTestError(testAlertError instanceof Error ? testAlertError.message : 'Gagal mengirim test alert.');
    } finally {
      setTestingAlert(null);
    }
  };

  const normalizedVoiceSearch = ttsVoiceSearch.trim().toLocaleLowerCase();
  const visibleResponsiveVoices = responsiveVoices.filter(voice =>
    `${voice.name} ${voice.lang} ${voice.gender} ${voice.provider ?? ''}`.toLocaleLowerCase().includes(normalizedVoiceSearch),
  );
  const visibleBrowserVoices = browserVoices.filter(voice =>
    `${voice.name} ${voice.lang} ${voice.voiceURI}`.toLocaleLowerCase().includes(normalizedVoiceSearch),
  );

  return (
    <main className="fixed inset-0 overflow-hidden bg-transparent">
      <style jsx global>{`html, body { background: transparent !important; overflow: hidden; }`}</style>
      {alert && (
        <iframe
          ref={alertFrameRef}
          title="SociaBuzz alert"
          sandbox="allow-scripts allow-presentation"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          srcDoc={previewHtml}
          onLoad={() => alertFrameReadyRef.current?.()}
          className={`absolute inset-0 h-full w-full border-0 transition-opacity duration-300 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        />
      )}
      {sharePlayerOverlay && visible && (
        <SociaBuzzShareEmbed
          overlay={sharePlayerOverlay}
          durationMs={sharePlaybackDurationMs}
          remainingMs={sharePlaybackRemainingMs}
          onStarted={notifyShareMediaStarted}
          onUnavailable={notifyShareMediaEnded}
        />
      )}
      {isAdmin && (
        <>
          <button
            type="button"
            aria-label="Pengaturan SociaBuzz"
            onClick={() => setSettingsOpen(true)}
            className="fixed bottom-5 right-5 flex h-11 w-11 items-center justify-center rounded-full border border-violet-300/30 bg-slate-950/90 text-violet-200 shadow-xl backdrop-blur hover:bg-violet-950"
          >
            <Settings size={19} />
          </button>
        </>
      )}
      <div className="fixed bottom-5 left-1/2 z-40 w-[min(92vw,360px)] -translate-x-1/2">
        <button
          type="button"
          onClick={unlockAudio}
          data-audio-unlock
          aria-label={audioStatusMessage}
          className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-semibold shadow-lg backdrop-blur ${
            audioStatus === 'error'
              ? 'border-red-300/40 bg-red-950/90 text-red-100'
              : audioStatus === 'locked'
                ? 'border-amber-300/40 bg-slate-950/90 text-amber-100'
                : 'border-emerald-300/30 bg-slate-950/85 text-emerald-100'
          }`}
        >
          {audioStatus === 'checking' || audioStatus === 'playing' || audioStatus === 'speaking'
            ? <LoaderCircle size={16} className="shrink-0 animate-spin" />
            : audioStatus === 'ready'
              ? <Volume2 size={16} className="shrink-0" />
              : <VolumeX size={16} className="shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{audioStatusMessage}</span>
          {audioProgress !== null && <span className="shrink-0 tabular-nums">{audioProgress}%</span>}
        </button>
        {(audioStatus === 'checking' || audioStatus === 'playing' || audioStatus === 'speaking') && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-950/80">
            <div
              className={`h-full rounded-full bg-emerald-400 transition-[width] duration-150 ${audioProgress === null ? 'w-1/3 animate-pulse' : ''}`}
              style={audioProgress === null ? undefined : { width: `${audioProgress}%` }}
            />
          </div>
        )}
      </div>
      {settingsOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
          <section className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100 shadow-2xl">
            <header className="mb-5 flex items-center justify-between">
              <div>
                <h1 className="text-lg font-bold">Pengaturan SociaBuzz Alert</h1>
                <p className="mt-1 text-xs text-slate-400">Kode custom berjalan di iframe sandbox terisolasi; JavaScript tidak dapat mengakses halaman utama.</p>
              </div>
              <button type="button" onClick={() => setSettingsOpen(false)} aria-label="Tutup pengaturan" className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white">
                <X size={18} />
              </button>
            </header>

            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-2" aria-label="Kategori pengaturan alert">
                <button
                  type="button"
                  aria-pressed={settingsTab === 'alert'}
                  onClick={() => setSettingsTab('alert')}
                  className={`rounded-lg border px-4 py-2 text-sm font-semibold ${settingsTab === 'alert' ? 'border-violet-400 bg-violet-500/20 text-violet-100' : 'border-slate-700 bg-slate-900 text-slate-400'}`}
                >
                  Alert Biasa
                </button>
                <button
                  type="button"
                  aria-pressed={settingsTab === 'mediaShare'}
                  onClick={() => setSettingsTab('mediaShare')}
                  className={`rounded-lg border px-4 py-2 text-sm font-semibold ${settingsTab === 'mediaShare' ? 'border-violet-400 bg-violet-500/20 text-violet-100' : 'border-slate-700 bg-slate-900 text-slate-400'}`}
                >
                  MediaShare
                </button>
              </div>

              {settingsTab === 'alert' && <div>
              <div>
                <label className="mb-2 block text-sm font-semibold">Mode alert</label>
                <p className="mb-3 text-xs leading-5 text-slate-400">
                  TTS otomatis membaca nominal, aksi, nama, dan pesan setelah suara donasi selesai. ResponsiveVoice dipakai jika API key dikonfigurasi; jika tidak, browser menggunakan suara TTS bawaannya. Teks donasi dikirim ke penyedia TTS saat ResponsiveVoice aktif.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(['default', 'custom'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setConfig((current) => ({ ...current, mode }))}
                      className={`rounded-lg border px-4 py-2 text-sm font-semibold capitalize ${config.mode === mode ? 'border-violet-400 bg-violet-500/20 text-violet-100' : 'border-slate-700 bg-slate-900 text-slate-400'}`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
              </div>}

              <section className="rounded-xl border border-violet-400/25 bg-violet-950/20 p-4">
                <h2 className="text-sm font-semibold">Tes {settingsTab === 'alert' ? 'alert biasa' : 'MediaShare'}</h2>
                <p className="mt-1 text-xs leading-5 text-slate-400">Pengaturan akan tertutup setelah tes dikirim supaya alert terlihat langsung di halaman /sociabuzz.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {settingsTab === 'alert' && (
                  <button
                    type="button"
                    onClick={() => void testAlert(false)}
                    disabled={testingAlert !== null}
                    className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-60"
                  >
                    {testingAlert === 'regular' ? 'Mengirim...' : 'Test Alert Biasa'}
                  </button>
                  )}
                  {settingsTab === 'mediaShare' && (
                  <button
                    type="button"
                    onClick={() => void testAlert(true)}
                    disabled={testingAlert !== null}
                    className="rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/25 disabled:opacity-60"
                  >
                    {testingAlert === 'mediaShare' ? 'Mengirim...' : 'Test MediaShare'}
                  </button>
                  )}
                </div>
                {testError && <p role="alert" className="mt-3 text-xs text-red-300">{testError}</p>}
              </section>

              {settingsTab === 'alert' && config.mode === 'custom' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-2 text-sm font-semibold"><Code2 size={16} /> Kode alert custom</h2>
                      <p className="mt-1 text-xs text-slate-400">HTML, CSS, dan JavaScript ditampilkan dan dapat diedit di sini.</p>
                    </div>
                    <button
                      type="button"
                      onClick={copyDefaultToCustom}
                      className="flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/20"
                    >
                      <Copy size={14} /> Salin template &amp; style default
                    </button>
                  </div>

                  <div>
                    <label htmlFor="sociabuzz-html" className="mb-2 block text-xs font-semibold text-emerald-200">HTML</label>
                    <textarea
                      id="sociabuzz-html"
                      value={config.html}
                      onChange={(event) => setConfig((current) => ({ ...current, html: event.target.value }))}
                      rows={8}
                      spellCheck={false}
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 font-mono text-xs leading-5 text-emerald-100 outline-none focus:border-violet-400"
                    />
                    <p className="mt-2 text-xs leading-5 text-slate-400">
                        Nominal memakai kode mata uang dari payload dengan titik pemisah ribuan dan koma desimal, misalnya <code>IDR 50.000</code> atau <code>MYR 12.500</code>. Placeholder <code>{'{{amount}}'}</code> tetap tersedia dan payload asli ada di <code>window.sociabuzz.payload</code>.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="sociabuzz-css" className="mb-2 block text-xs font-semibold text-cyan-200">CSS</label>
                    <textarea
                      id="sociabuzz-css"
                      value={config.css}
                      onChange={(event) => setConfig((current) => ({ ...current, css: event.target.value }))}
                      rows={12}
                      spellCheck={false}
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 font-mono text-xs leading-5 text-cyan-100 outline-none focus:border-violet-400"
                    />
                  </div>

                  <div>
                    <label htmlFor="sociabuzz-javascript" className="mb-2 block text-xs font-semibold text-amber-200">JavaScript</label>
                    <textarea
                      id="sociabuzz-javascript"
                      value={config.javascript}
                      onChange={(event) => setConfig((current) => ({ ...current, javascript: event.target.value }))}
                      rows={8}
                      spellCheck={false}
                      placeholder={'// Data tersedia di window.sociabuzz, termasuk shareUrl, overlayOptions, dan payload.\nconst { amount, supporter, message, shareUrl, payload, overlayOptions } = window.sociabuzz;\n\n// {{sound}} menjadi URL suara custom atau "" jika suara tidak dipilih.\nconst soundUrl = {{sound}};\nif (soundUrl) new Audio(soundUrl).play().catch(console.error);\n\nconst amountEl = document.querySelector("#amount");\nif (amountEl) amountEl.textContent = String(amount ?? "");'}
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 font-mono text-xs leading-5 text-amber-100 outline-none focus:border-violet-400"
                    />
                    <p className="mt-2 text-xs leading-5 text-amber-200/80">
                      Media share YouTube, TikTok, Instagram, atau file video diputar di slot <code>.custom-media</code> dengan durasi maksimum dihitung dari nominal yang dikonversi ke IDR menggunakan kurs harian (patokan default Rp100/detik), terpisah dari durasi alert. Player video dilanjutkan sampai media selesai atau batas durasi tercapai; durasi dan progress bar tampil di bawah player. Urutan MediaShare, suara, dan TTS dapat diatur pada tab MediaShare. Dimensi slot MediaShare otomatis dibuat landscape. Jika tidak ada media share, slot menampilkan URL media default. Posisi dan ukuran slot mengikuti HTML/CSS kustom dan pengaturan ukuran media. Gunakan satu <code>.custom-media</code> di dalam <code>.cyber-alert</code>, sebelum <code>.cyber-card</code>. Placeholder <code>{'{amount}'}</code>, <code>{'{from_text}'}</code>, <code>{'{supporter}'}</code>, dan <code>{'{message}'}</code> maupun format lama dua kurung kurawal tetap didukung. URL payload tersedia di <code>window.sociabuzz.payload</code>. <code>{'{{sound}}'}</code> menjadi URL suara custom jika toggle suara aktif dan file dipilih, atau string kosong jika tidak ada. Saat token ini dipakai, suara diserahkan ke JavaScript agar tidak diputar dua kali. Data <code>window.sociabuzz</code> mencakup <code>amount</code>, <code>supporter</code>, <code>message</code>, <code>shareUrl</code>, <code>overlayOptions</code>, <code>sound</code>, dan <code>payload</code> tanpa field token/kontak. Parameter MediaShare dari query URL dapat mengatur warna, opacity, font, TTS, embed, dan izin konten bertanda NSFW. JavaScript berjalan di iframe sandbox; jalankan hanya kode yang kamu percaya.
                    </p>
                  </div>
                </div>
              )}

              {settingsTab === 'alert' && <div>
                <label htmlFor="sociabuzz-duration" className="mb-2 block text-sm font-semibold">Durasi alert (detik)</label>
                <input
                  id="sociabuzz-duration"
                  type="number"
                  min={1}
                  max={60}
                  value={Math.round(config.durationMs / 1000)}
                  onChange={(event) => setConfig((current) => ({ ...current, durationMs: Number(event.target.value) * 1000 }))}
                  className="w-28 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-violet-400"
                />
              </div>}

              {settingsTab === 'alert' && <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-semibold"><Volume2 size={16} /> Suara donasi</h2>
                    <p className="mt-1 text-xs leading-5 text-slate-400">Aktifkan untuk memakai file suara pilihanmu, bukan suara atau media audio dari payload SociaBuzz.</p>
                  </div>
                  <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-semibold text-slate-200">
                    <input
                      type="checkbox"
                      checked={config.useCustomSound}
                      onChange={(event) => setConfig(current => ({ ...current, useCustomSound: event.target.checked }))}
                      className="h-4 w-4 accent-violet-500"
                    />
                    Gunakan suara custom
                  </label>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="URL file suara donasi custom"
                    value={config.customSoundUrl}
                    onChange={(event) => setConfig(current => ({ ...current, customSoundUrl: event.target.value }))}
                    placeholder="URL file audio atau unggah file"
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                  />
                  <input
                    ref={customSoundInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm"
                    className="hidden"
                    onChange={(event) => void uploadCustomSound(event.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => customSoundInputRef.current?.click()}
                    disabled={uploadingCustomSound}
                    className="flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/20 disabled:opacity-60"
                  >
                    {uploadingCustomSound ? <LoaderCircle size={14} className="animate-spin" /> : <Upload size={14} />}
                    {uploadingCustomSound ? 'Mengunggah...' : 'Pilih file'}
                  </button>
                  {config.customSoundUrl && (
                    <button
                      type="button"
                      onClick={() => setConfig(current => ({ ...current, customSoundUrl: '' }))}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                {config.useCustomSound && !config.customSoundUrl && (
                  <p role="alert" className="mt-2 text-xs text-amber-300">Pilih file suara terlebih dahulu sebelum menyimpan.</p>
                )}
                <p className="mt-2 text-[11px] text-slate-500">Format audio umum, maksimal 15 MB. Suara custom hanya diputar ketika toggle aktif.</p>
              </section>}

              {settingsTab === 'mediaShare' && <section className="rounded-xl border border-violet-400/20 bg-violet-950/10 p-4">
                <h2 className="text-sm font-semibold">Suara khusus MediaShare</h2>
                <p className="mt-1 text-xs leading-5 text-slate-400">
                  Opsional dan terpisah dari alert biasa. Jika diisi, suara ini menggantikan suara alert biasa saat MediaShare; jika kosong, suara alert biasa digunakan. Urutannya mengikuti pengaturan di bawah. Tidak digunakan saat JavaScript custom mengelola suara dengan token <code>{'{{sound}}'}</code>.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="URL suara khusus MediaShare"
                    value={config.mediaShareSoundUrl}
                    onChange={event => setConfig(current => ({ ...current, mediaShareSoundUrl: event.target.value }))}
                    placeholder="URL HTTPS atau unggahan file audio"
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                  />
                  <input
                    ref={mediaShareSoundInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm"
                    className="hidden"
                    onChange={event => void uploadCustomSound(event.target.files?.[0], 'mediaShare')}
                  />
                  <button
                    type="button"
                    onClick={() => mediaShareSoundInputRef.current?.click()}
                    disabled={uploadingCustomSound}
                    className="flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/20 disabled:opacity-60"
                  >
                    {uploadingCustomSound ? <LoaderCircle size={14} className="animate-spin" /> : <Upload size={14} />}
                    {uploadingCustomSound ? 'Mengunggah...' : 'Pilih file'}
                  </button>
                  {config.mediaShareSoundUrl && (
                    <button
                      type="button"
                      onClick={() => setConfig(current => ({ ...current, mediaShareSoundUrl: '' }))}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-200">
                  <input
                    type="checkbox"
                    checked={config.mediaShareTTS}
                    onChange={event => setConfig(current => ({ ...current, mediaShareTTS: event.target.checked }))}
                    className="h-4 w-4 accent-violet-500"
                  />
                  Bacakan TTS pada alert MediaShare
                </label>
              </section>}

              {settingsTab === 'mediaShare' && <section className="rounded-xl border border-violet-400/20 bg-violet-950/10 p-4">
                <h2 className="text-sm font-semibold">Urutan pemutaran MediaShare</h2>
                <p className="mb-3 mt-1 text-xs leading-5 text-slate-400">
                  Atur urutan suara notifikasi, TTS, dan video. Gunakan tombol Naik/Turun untuk menyusun prioritas.
                </p>
                <ol className="space-y-2">
                  {config.mediaShareSequence.map((step, index) => (
                    <li key={step} className="flex items-center justify-between gap-3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
                      <span className="text-sm text-slate-100">{index + 1}. {MEDIA_SHARE_SEQUENCE_LABELS[step]}</span>
                      <span className="flex gap-2">
                        <button
                          type="button"
                          aria-label={`Naikkan ${MEDIA_SHARE_SEQUENCE_LABELS[step]}`}
                          disabled={index === 0}
                          onClick={() => setConfig(current => {
                            const sequence = [...current.mediaShareSequence];
                            [sequence[index - 1], sequence[index]] = [sequence[index], sequence[index - 1]];
                            return { ...current, mediaShareSequence: sequence };
                          })}
                          className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                        >
                          Naik
                        </button>
                        <button
                          type="button"
                          aria-label={`Turunkan ${MEDIA_SHARE_SEQUENCE_LABELS[step]}`}
                          disabled={index === config.mediaShareSequence.length - 1}
                          onClick={() => setConfig(current => {
                            const sequence = [...current.mediaShareSequence];
                            [sequence[index], sequence[index + 1]] = [sequence[index + 1], sequence[index]];
                            return { ...current, mediaShareSequence: sequence };
                          })}
                          className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                        >
                          Turun
                        </button>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>}

              {settingsTab === 'alert' && <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div>
                  <h2 className="text-sm font-semibold">Suara TTS donasi</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Pilihan suara ini dipakai oleh Alert Biasa dan MediaShare. API TTS aplikasi dapat dipakai tanpa login pengguna. ResponsiveVoice memakai API key dan secret server-to-server di environment server, bukan verifikasi URL/site code browser; secret tidak dikirim ke browser.
                  </p>
                </div>
                <label htmlFor="sociabuzz-tts-search" className="mb-2 mt-4 block text-xs font-semibold">Cari suara berdasarkan nama, bahasa, atau penyedia</label>
                <input
                  id="sociabuzz-tts-search"
                  type="search"
                  value={ttsVoiceSearch}
                  onChange={event => setTtsVoiceSearch(event.target.value)}
                  placeholder="Contoh: Indonesian, female, en-US"
                  className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                />
                <label htmlFor="sociabuzz-tts-voice" className="sr-only">Pilih suara TTS</label>
                <select
                  id="sociabuzz-tts-voice"
                  value={config.ttsVoice}
                  onChange={event => setConfig(current => ({ ...current, ttsVoice: event.target.value }))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-violet-400"
                >
                  <option value="browser:default">Suara bawaan browser (Indonesia)</option>
                  {config.ttsVoice.startsWith('responsive:') &&
                    !responsiveVoices.some(voice => `responsive:${encodeURIComponent(voice.name)}` === config.ttsVoice) && (
                      <option value={config.ttsVoice}>Suara ResponsiveVoice tersimpan (tidak ada di katalog saat ini)</option>
                    )}
                  {config.ttsVoice.startsWith('browser:') &&
                    config.ttsVoice !== 'browser:default' &&
                    !browserVoices.some(voice => `browser:${encodeURIComponent(voice.voiceURI)}` === config.ttsVoice) && (
                      <option value={config.ttsVoice}>Suara browser tersimpan (tidak tersedia di perangkat ini)</option>
                    )}
                  {visibleResponsiveVoices.length > 0 && (
                    <optgroup label={`ResponsiveVoice (${visibleResponsiveVoices.length})`}>
                      {visibleResponsiveVoices.map(voice => (
                        <option
                          key={`${voice.name}:${voice.lang}`}
                          value={`responsive:${encodeURIComponent(voice.name)}`}
                          disabled={voice.deprecated}
                        >
                          {voice.flag} {voice.name} · {voice.lang} · {voice.gender === 'f' ? 'female' : 'male'}
                          {voice.provider ? ` · ${voice.provider}` : ''}
                          {voice.isByok ? ' · BYOK' : ''}
                          {voice.deprecated ? ' · deprecated' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {visibleBrowserVoices.length > 0 && (
                    <optgroup label={`Suara tersedia di browser (${visibleBrowserVoices.length})`}>
                      {visibleBrowserVoices.map(voice => (
                        <option key={voice.voiceURI} value={`browser:${encodeURIComponent(voice.voiceURI)}`}>
                          {voice.name} · {voice.lang}{voice.default ? ' · default' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="text-xs text-slate-300">
                    Kecepatan: {config.ttsRate.toFixed(1)}×
                    <input
                      type="range"
                      min="0.5"
                      max="2"
                      step="0.1"
                      value={config.ttsRate}
                      onChange={event => setConfig(current => ({ ...current, ttsRate: Number(event.target.value) }))}
                      className="mt-2 w-full accent-violet-500"
                    />
                  </label>
                  <label className="text-xs text-slate-300">
                    Pitch: {config.ttsPitch.toFixed(1)}×
                    <input
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={config.ttsPitch}
                      onChange={event => setConfig(current => ({ ...current, ttsPitch: Number(event.target.value) }))}
                      className="mt-2 w-full accent-violet-500"
                    />
                  </label>
                </div>
                {loadingTtsVoices && <p className="mt-2 text-xs text-violet-200">Memuat katalog suara...</p>}
                {!responsiveVoiceConfigured && (
                  <p className="mt-2 text-xs leading-5 text-amber-200">
                    Kredensial server ResponsiveVoice belum tersedia; TTS akan tetap berjalan menggunakan suara browser. Atur <code>RESPONSIVEVOICE_API_KEY</code> dan <code>RESPONSIVEVOICE_API_SECRET</code> di environment server untuk mengaktifkan katalog dan TTS ResponsiveVoice.
                  </p>
                )}
                {ttsVoiceError && <p role="alert" className="mt-2 text-xs text-red-300">{ttsVoiceError}</p>}
                {responsiveVoiceConfigured && responsiveVoices.length === 0 && !loadingTtsVoices && (
                  <p className="mt-2 text-xs text-amber-200">Katalog ResponsiveVoice kosong atau belum berhasil dimuat. Pilihan suara browser tetap tersedia.</p>
                )}
              </section>}

              {settingsTab === 'alert' && <section className="rounded-xl border border-cyan-400/20 bg-slate-900/70 p-4">
                <label htmlFor="sociabuzz-default-media" className="mb-2 block text-sm font-semibold">Media default `.custom-media`</label>
                <p className="mb-3 text-xs leading-5 text-slate-400">
                  Ditampilkan di `.custom-media` hanya jika alert tidak menerima URL MediaShare atau URL media. Ukuran dan posisi mengikuti CSS `.custom-media`. Gunakan URL publik HTTPS langsung ke file, misalnya WebM, MP4, atau gambar.
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="sociabuzz-default-media"
                    type="url"
                    value={config.defaultMediaUrl}
                    onChange={event => setConfig(current => ({ ...current, defaultMediaUrl: event.target.value }))}
                    placeholder="https://cdn.example.com/default.webm"
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-cyan-400"
                  />
                  {config.defaultMediaUrl && (
                    <button
                      type="button"
                      onClick={() => setConfig(current => ({ ...current, defaultMediaUrl: '' }))}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                {config.defaultMediaUrl && /\.(mp4|webm|m4v|mov)(?:$|[?#])/i.test(config.defaultMediaUrl) && (
                  <div className="mt-3 aspect-video max-w-sm overflow-hidden rounded-lg bg-black">
                    <video src={config.defaultMediaUrl} muted loop playsInline autoPlay className="h-full w-full object-contain" />
                  </div>
                )}
                {config.defaultMediaUrl && !/\.(mp4|webm|m4v|mov)(?:$|[?#])/i.test(config.defaultMediaUrl) && (
                  <div
                    role="img"
                    aria-label="Pratinjau media default"
                    className="mt-3 aspect-video max-w-sm rounded-lg bg-black bg-contain bg-center bg-no-repeat"
                    style={{ backgroundImage: `url("${config.defaultMediaUrl}")` }}
                  />
                )}
              </section>}

              {settingsTab === 'alert' && <section className="rounded-xl border border-cyan-400/20 bg-slate-900/70 p-4">
                <h2 className="text-sm font-semibold">Ukuran `.custom-media` — alert biasa</h2>
                <p className="mb-3 mt-1 text-xs leading-5 text-slate-400">
                  Berlaku untuk alert tanpa MediaShare. Ukuran ini mengatur lebar dan tinggi slot `.custom-media`.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="sociabuzz-custom-media-width" className="text-xs text-slate-300">
                    Lebar (px)
                    <input
                      id="sociabuzz-custom-media-width"
                      type="number"
                      min={120}
                      max={1920}
                      step={1}
                      value={config.customMediaWidth}
                      onChange={event => setConfig(current => ({ ...current, customMediaWidth: Number(event.target.value) }))}
                      className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-cyan-400"
                    />
                  </label>
                  <label htmlFor="sociabuzz-custom-media-height" className="text-xs text-slate-300">
                    Tinggi (px)
                    <input
                      id="sociabuzz-custom-media-height"
                      type="number"
                      min={90}
                      max={1080}
                      step={1}
                      value={config.customMediaHeight}
                      onChange={event => setConfig(current => ({ ...current, customMediaHeight: Number(event.target.value) }))}
                      className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-cyan-400"
                    />
                  </label>
                </div>
              </section>}

              {settingsTab === 'mediaShare' && <section className="rounded-xl border border-violet-400/20 bg-slate-900/70 p-4">
                <h2 className="text-sm font-semibold">Ukuran `.custom-media` — MediaShare</h2>
                <p className="mb-3 mt-1 text-xs leading-5 text-slate-400">
                  Berlaku khusus saat MediaShare diterima. Player mengisi slot ini; jika tinggi lebih besar dari lebar, ukuran otomatis ditukar agar landscape.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="sociabuzz-media-share-width" className="text-xs text-slate-300">
                    Lebar (px)
                    <input
                      id="sociabuzz-media-share-width"
                      type="number"
                      min={120}
                      max={1920}
                      step={1}
                      value={config.mediaShareWidth}
                      onChange={event => setConfig(current => ({ ...current, mediaShareWidth: Number(event.target.value) }))}
                      className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                    />
                  </label>
                  <label htmlFor="sociabuzz-media-share-height" className="text-xs text-slate-300">
                    Tinggi (px)
                    <input
                      id="sociabuzz-media-share-height"
                      type="number"
                      min={90}
                      max={1080}
                      step={1}
                      value={config.mediaShareHeight}
                      onChange={event => setConfig(current => ({ ...current, mediaShareHeight: Number(event.target.value) }))}
                      className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                    />
                  </label>
                </div>
              </section>}

              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <label htmlFor="sociabuzz-token" className="mb-2 block text-sm font-semibold">Webhook token</label>
                <p className="mb-3 text-xs leading-5 text-slate-400">Masukkan token yang sama dengan pengaturan webhook SociaBuzz. Token disimpan sebagai teks biasa agar dapat dicocokkan langsung; batasi akses ke database dan URL callback.</p>
                <input
                  id="sociabuzz-token"
                  type="password"
                  autoComplete="new-password"
                  value={webhookToken}
                  onChange={(event) => setWebhookToken(event.target.value)}
                  placeholder={config.webhookTokenConfigured ? 'Token sudah tersimpan — isi hanya jika ingin mengganti' : 'Masukkan token webhook'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-violet-400"
                />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-black/40 px-3 py-2 text-xs text-cyan-200">{displayedCallbackUrl}</code>
                  <button type="button" onClick={copyCallbackUrl} className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800">
                    <Copy size={14} /> {copied ? 'Tersalin' : 'Salin URL'}
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-500">Isi token yang sama di atas lalu salin URL untuk parameter token URL. URL salinan memuat token pada parameter <code>?token=</code>; jaga URL tersebut tetap privat.</p>
              </div>

              <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">Log payload webhook</h2>
                    <p className="mt-1 text-xs text-slate-400">Maksimal 20 webhook valid terakhir. Token dan field sensitif dikecualikan.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadWebhookLogs()}
                    disabled={loadingWebhookLogs}
                    className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800 disabled:opacity-60"
                  >
                    <RefreshCw size={14} className={loadingWebhookLogs ? 'animate-spin' : ''} />
                    Muat ulang
                  </button>
                </div>
                {webhookLogs.length === 0 ? (
                  <p className="rounded-lg bg-black/30 px-3 py-4 text-center text-xs text-slate-500">
                    {loadingWebhookLogs ? 'Memuat log...' : 'Belum ada webhook valid yang tercatat.'}
                  </p>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {webhookLogs.map((log) => (
                      <details key={log.id} className="rounded-lg border border-slate-800 bg-black/30 p-3">
                        <summary className="cursor-pointer text-xs text-slate-200">
                          <span className="font-semibold">{log.mapped?.supporter || 'Supporter'}</span>
                          <span className="text-slate-400"> · {log.mapped?.amount || '0'} · {log.eventType}</span>
                          <time className="mt-1 block text-[10px] text-slate-500">
                            {new Date(log.receivedAt).toLocaleString()}
                          </time>
                        </summary>
                        <div className="mt-3 space-y-3 text-xs">
                          <button
                            type="button"
                            onClick={() => void replayWebhookLog(log.id)}
                            disabled={replayingWebhookLogId !== null}
                            className="flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/20 disabled:opacity-60"
                          >
                            {replayingWebhookLogId === log.id
                              ? <LoaderCircle size={14} className="animate-spin" />
                              : <Play size={14} />}
                            {replayingWebhookLogId === log.id
                              ? 'Mengirim ulang...'
                              : replayedWebhookLogId === log.id
                                ? 'Alert diputar ulang'
                                : 'Putar ulang alert'}
                          </button>
                          <div>
                            <p className="mb-1 font-semibold text-violet-200">Hasil mapping alert</p>
                            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-slate-950 p-2 text-slate-300">{JSON.stringify(log.mapped, null, 2)}</pre>
                          </div>
                          <div>
                            <p className="mb-1 font-semibold text-cyan-200">Field payload diterima</p>
                            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-slate-950 p-2 text-slate-300">{JSON.stringify(log.payloadFields, null, 2)}</pre>
                          </div>
                        </div>
                      </details>
                    ))}
                  </div>
                )}
              </section>

              {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-950/40 px-3 py-2 text-sm text-red-200">{error}</p>}

              <footer className="flex justify-end gap-2 border-t border-slate-800 pt-4">
                <button type="button" onClick={() => setSettingsOpen(false)} className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">Batal</button>
                <button type="button" onClick={() => void saveSettings()} disabled={saving} className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-bold text-white hover:bg-violet-500 disabled:opacity-60">
                  {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />} Simpan
                </button>
              </footer>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
