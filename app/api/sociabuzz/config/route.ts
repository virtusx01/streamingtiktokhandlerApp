import { NextResponse } from 'next/server';
import { isAdminActionRequest } from '@/lib/adb-queue';
import { getSetting, setSetting } from '@/lib/db';

const CONFIG_KEY = 'sociabuzzAlertConfig';
const TOKEN_KEY = 'sociabuzzWebhookToken';
const TOKEN_HASH_KEY = 'sociabuzzWebhookTokenHash';
const DEFAULT_HTML = '<div class="cyber-alert"><div class="custom-media" style="background-image:url(\'{{mediaUrl}}\');"></div><div class="cyber-card"><div class="cyber-header"><span class="badge bell-ring">{{amount}}</span><span class="action">{{fromText}}</span><span class="user bell-ring">{{supporter}}</span></div><div class="cyber-msg">{{message}}</div></div></div>';
const DEFAULT_TTS_VOICE = process.env.RESPONSIVEVOICE_API_KEY?.trim() && process.env.RESPONSIVEVOICE_API_SECRET?.trim()
  ? `responsive:${encodeURIComponent('Indonesian Female')}`
  : 'browser:default';
const DEFAULT_MEDIA_SHARE_SEQUENCE = ['media', 'sound', 'tts'] as const;
type MediaShareSequenceStep = typeof DEFAULT_MEDIA_SHARE_SEQUENCE[number];

function isValidMediaShareSequence(value: unknown): value is MediaShareSequenceStep[] {
  return Array.isArray(value) &&
    value.length === DEFAULT_MEDIA_SHARE_SEQUENCE.length &&
    value.every(step => DEFAULT_MEDIA_SHARE_SEQUENCE.includes(step)) &&
    new Set(value).size === DEFAULT_MEDIA_SHARE_SEQUENCE.length;
}

function isValidAlertHtml(html: unknown): html is string {
  return typeof html === 'string' &&
    html.length <= 30000 &&
    !/<\s*(script|iframe|object|embed|form|base|meta)\b/i.test(html) &&
    !/\bon[a-z]+\s*=/i.test(html) &&
    !/javascript\s*:/i.test(html) &&
    !/\bsrcdoc\s*=/i.test(html);
}

function isValidAlertCss(css: unknown): css is string {
  return typeof css === 'string' &&
    css.length <= 30000 &&
    !/<\s*\/?\s*(script|iframe|object|embed|form|base|meta)\b/i.test(css);
}

function isValidAlertJavascript(javascript: unknown): javascript is string {
  return typeof javascript === 'string' && javascript.length <= 15000;
}

function isValidDefaultMediaUrl(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      /\.(?:avif|gif|jpe?g|m4v|mov|mp4|png|webm|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

export async function GET() {
  const config = getSetting(CONFIG_KEY, {});
  const safeConfig = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const savedCustomSoundUrl = typeof safeConfig.customSoundUrl === 'string' ? safeConfig.customSoundUrl : '';
  const savedMediaShareSoundUrl = typeof safeConfig.mediaShareSoundUrl === 'string' ? safeConfig.mediaShareSoundUrl : '';
  const customSoundUrl = savedCustomSoundUrl.startsWith('/uploads/')
    ? `/api${savedCustomSoundUrl}`
    : savedCustomSoundUrl.length <= 2048
      ? savedCustomSoundUrl
      : '';
  const mediaShareSoundUrl = savedMediaShareSoundUrl.startsWith('/uploads/')
    ? `/api${savedMediaShareSoundUrl}`
    : savedMediaShareSoundUrl.length <= 2048
      ? savedMediaShareSoundUrl
      : '';
  return NextResponse.json({
    mode: safeConfig.mode === 'custom' ? 'custom' : 'default',
    html: isValidAlertHtml(safeConfig.html) ? safeConfig.html : DEFAULT_HTML,
    css: isValidAlertCss(safeConfig.css) ? safeConfig.css : '',
    javascript: isValidAlertJavascript(safeConfig.javascript) ? safeConfig.javascript : '',
    durationMs: Number.isInteger(safeConfig.durationMs) && safeConfig.durationMs >= 1000 && safeConfig.durationMs <= 60000
      ? safeConfig.durationMs
      : 8000,
    useCustomSound: safeConfig.useCustomSound === true,
    customSoundUrl,
    mediaShareSoundUrl,
    mediaShareTTS: safeConfig.mediaShareTTS !== false,
    mediaShareSequence: isValidMediaShareSequence(safeConfig.mediaShareSequence)
      ? safeConfig.mediaShareSequence
      : DEFAULT_MEDIA_SHARE_SEQUENCE,
    defaultMediaUrl: isValidDefaultMediaUrl(safeConfig.defaultMediaUrl) ? safeConfig.defaultMediaUrl : '',
    customMediaWidth: Number.isInteger(safeConfig.customMediaWidth) &&
      safeConfig.customMediaWidth >= 120 && safeConfig.customMediaWidth <= 1920
      ? safeConfig.customMediaWidth
      : 220,
    customMediaHeight: Number.isInteger(safeConfig.customMediaHeight) &&
      safeConfig.customMediaHeight >= 90 && safeConfig.customMediaHeight <= 1080
      ? safeConfig.customMediaHeight
      : 180,
    mediaShareWidth: Number.isInteger(safeConfig.mediaShareWidth) &&
      safeConfig.mediaShareWidth >= 120 && safeConfig.mediaShareWidth <= 1920
      ? safeConfig.mediaShareWidth
      : 560,
    mediaShareHeight: Number.isInteger(safeConfig.mediaShareHeight) &&
      safeConfig.mediaShareHeight >= 90 && safeConfig.mediaShareHeight <= 1080
      ? safeConfig.mediaShareHeight
      : 315,
    ttsVoice: typeof safeConfig.ttsVoice === 'string' && safeConfig.ttsVoice.length <= 300
      ? safeConfig.ttsVoice
      : DEFAULT_TTS_VOICE,
    ttsRate: typeof safeConfig.ttsRate === 'number' && Number.isFinite(safeConfig.ttsRate) && safeConfig.ttsRate >= 0.5 && safeConfig.ttsRate <= 2
      ? safeConfig.ttsRate
      : 1,
    ttsPitch: typeof safeConfig.ttsPitch === 'number' && Number.isFinite(safeConfig.ttsPitch) && safeConfig.ttsPitch >= 0 && safeConfig.ttsPitch <= 2
      ? safeConfig.ttsPitch
      : 1,
    webhookTokenConfigured: Boolean(
      process.env.SOCIABUZZ_WEBHOOK_TOKEN ||
      getSetting(TOKEN_KEY, '') ||
      getSetting(TOKEN_HASH_KEY, ''),
    ),
  });
}

export async function POST(req: Request) {
  if (!(await isAdminActionRequest(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Konfigurasi tidak valid.' }, { status: 400 });
    }

    const {
      mode,
      html,
      css = '',
      javascript = '',
      durationMs,
      useCustomSound = false,
      customSoundUrl = '',
      mediaShareSoundUrl = '',
      mediaShareTTS = true,
      mediaShareSequence = DEFAULT_MEDIA_SHARE_SEQUENCE,
      defaultMediaUrl = '',
      customMediaWidth = 220,
      customMediaHeight = 180,
      mediaShareWidth = 560,
      mediaShareHeight = 315,
      ttsVoice = DEFAULT_TTS_VOICE,
      ttsRate = 1,
      ttsPitch = 1,
      webhookToken,
    } = body;
    if (mode !== 'default' && mode !== 'custom') {
      return NextResponse.json({ error: 'Mode alert tidak valid.' }, { status: 400 });
    }
    if (!isValidAlertHtml(html)) {
      return NextResponse.json({ error: 'HTML maksimal 30.000 karakter dan tidak boleh memuat script, event handler, atau iframe.' }, { status: 400 });
    }
    if (!isValidAlertCss(css)) {
      return NextResponse.json({ error: 'CSS harus berupa teks maksimal 30.000 karakter dan tidak boleh memuat tag HTML aktif.' }, { status: 400 });
    }
    if (!isValidAlertJavascript(javascript)) {
      return NextResponse.json({ error: 'JavaScript harus berupa teks maksimal 15.000 karakter.' }, { status: 400 });
    }
    if (!Number.isInteger(durationMs) || durationMs < 1000 || durationMs > 60000) {
      return NextResponse.json({ error: 'Durasi alert harus antara 1 sampai 60 detik.' }, { status: 400 });
    }
    if (typeof useCustomSound !== 'boolean') {
      return NextResponse.json({ error: 'Pengaturan suara custom tidak valid.' }, { status: 400 });
    }
    if (typeof mediaShareTTS !== 'boolean') {
      return NextResponse.json({ error: 'Pengaturan TTS MediaShare tidak valid.' }, { status: 400 });
    }
    if (!isValidMediaShareSequence(mediaShareSequence)) {
      return NextResponse.json({ error: 'Urutan MediaShare tidak valid.' }, { status: 400 });
    }
    if (
      typeof customSoundUrl !== 'string' ||
      customSoundUrl.length > 2048 ||
      (customSoundUrl !== '' && !(
        /^\/api\/uploads\/[A-Za-z0-9._-]+$/.test(customSoundUrl) ||
        /^https:\/\/[^\s]+$/i.test(customSoundUrl)
      ))
    ) {
      return NextResponse.json({ error: 'URL suara harus berupa file unggahan atau URL HTTPS yang valid.' }, { status: 400 });
    }
    if (
      typeof mediaShareSoundUrl !== 'string' ||
      mediaShareSoundUrl.length > 2048 ||
      (mediaShareSoundUrl !== '' && !(
        /^\/api\/uploads\/[A-Za-z0-9._-]+$/.test(mediaShareSoundUrl) ||
        /^https:\/\/[^\s]+$/i.test(mediaShareSoundUrl)
      ))
    ) {
      return NextResponse.json({ error: 'URL suara MediaShare harus berupa file unggahan atau URL HTTPS yang valid.' }, { status: 400 });
    }
    if (useCustomSound && !customSoundUrl) {
      return NextResponse.json({ error: 'Pilih file suara custom sebelum mengaktifkannya.' }, { status: 400 });
    }
    if (!isValidDefaultMediaUrl(defaultMediaUrl)) {
      return NextResponse.json({ error: 'URL media default harus berupa URL HTTPS langsung ke file gambar atau video, seperti WebM.' }, { status: 400 });
    }
    if (!Number.isInteger(customMediaWidth) || customMediaWidth < 120 || customMediaWidth > 1920) {
      return NextResponse.json({ error: 'Lebar media default harus antara 120 dan 1920 piksel.' }, { status: 400 });
    }
    if (!Number.isInteger(customMediaHeight) || customMediaHeight < 90 || customMediaHeight > 1080) {
      return NextResponse.json({ error: 'Tinggi media default harus antara 90 dan 1080 piksel.' }, { status: 400 });
    }
    if (!Number.isInteger(mediaShareWidth) || mediaShareWidth < 120 || mediaShareWidth > 1920) {
      return NextResponse.json({ error: 'Lebar MediaShare harus antara 120 dan 1920 piksel.' }, { status: 400 });
    }
    if (!Number.isInteger(mediaShareHeight) || mediaShareHeight < 90 || mediaShareHeight > 1080) {
      return NextResponse.json({ error: 'Tinggi MediaShare harus antara 90 dan 1080 piksel.' }, { status: 400 });
    }
    if (
      typeof ttsVoice !== 'string' ||
      ttsVoice.length > 300 ||
      (ttsVoice !== 'browser:default' && !/^(?:browser|responsive):.+$/.test(ttsVoice))
    ) {
      return NextResponse.json({ error: 'Pilihan suara TTS tidak valid.' }, { status: 400 });
    }
    if (typeof ttsRate !== 'number' || !Number.isFinite(ttsRate) || ttsRate < 0.5 || ttsRate > 2) {
      return NextResponse.json({ error: 'Kecepatan TTS harus antara 0,5 dan 2.' }, { status: 400 });
    }
    if (typeof ttsPitch !== 'number' || !Number.isFinite(ttsPitch) || ttsPitch < 0 || ttsPitch > 2) {
      return NextResponse.json({ error: 'Nada TTS harus antara 0 dan 2.' }, { status: 400 });
    }
    if (webhookToken !== undefined && webhookToken !== '' &&
      (typeof webhookToken !== 'string' || webhookToken.length < 16 || webhookToken.length > 256)) {
      return NextResponse.json({ error: 'Webhook token harus berisi 16 sampai 256 karakter.' }, { status: 400 });
    }

    setSetting(CONFIG_KEY, {
      mode,
      html,
      css,
      javascript,
      durationMs,
      useCustomSound,
      customSoundUrl,
      mediaShareSoundUrl,
      mediaShareTTS,
      mediaShareSequence,
      defaultMediaUrl,
      customMediaWidth,
      customMediaHeight,
      mediaShareWidth,
      mediaShareHeight,
      ttsVoice,
      ttsRate,
      ttsPitch,
    });
    if (typeof webhookToken === 'string' && webhookToken.length > 0) {
      setSetting(TOKEN_KEY, webhookToken);
      setSetting(TOKEN_HASH_KEY, '');
    }

    return NextResponse.json({
      success: true,
      webhookTokenConfigured: Boolean(
        process.env.SOCIABUZZ_WEBHOOK_TOKEN ||
        webhookToken ||
        getSetting(TOKEN_KEY, '') ||
        getSetting(TOKEN_HASH_KEY, ''),
      ),
    });
  } catch (error) {
    console.error('[SociaBuzz] Failed to save alert config:', error);
    return NextResponse.json({ error: 'Gagal menyimpan konfigurasi SociaBuzz.' }, { status: 500 });
  }
}
