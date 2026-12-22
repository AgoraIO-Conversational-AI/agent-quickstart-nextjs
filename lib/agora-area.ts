import { Area, type AgoraArea } from 'agora-agents';

// AGORA_AREA is your project's Console region (server-side only). Unset means US.
const AREA_BY_NAME: Record<string, AgoraArea> = {
  US: Area.US,
  NORTH_AMERICA: Area.US,
  EU: Area.EU,
  EUROPE: Area.EU,
  AP: Area.AP,
  ASIA_PACIFIC: Area.AP,
  CN: Area.CN,
  CHINA: Area.CN,
};

// Provider defaults for Console regions that need your own LLM and TTS keys.
export const REGIONAL_LLM_URL =
  'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
export const REGIONAL_LLM_MODEL = 'qwen-plus';
export const REGIONAL_TTS_MODEL = 'speech-01-turbo';
export const REGIONAL_TTS_VOICE_ID = 'female-shaonv';
export const REGIONAL_TTS_SAMPLE_RATE = 16000;

export interface RegionalProviders {
  llmApiKey: string;
  llmUrl: string;
  llmModel: string;
  ttsApiKey: string;
  ttsModel: string;
  ttsVoiceId: string;
}

export function getAgoraArea(value = process.env.AGORA_AREA): AgoraArea {
  const name = (value ?? '').trim().toUpperCase();
  if (!name) return Area.US;
  const area = AREA_BY_NAME[name];
  if (area === undefined) {
    const supported = Object.keys(AREA_BY_NAME).sort().join(', ');
    throw new Error(`Unsupported AGORA_AREA '${value}'. Use one of: ${supported}.`);
  }
  return area;
}

// Returns the provider settings when the area needs your own keys, or null
// when it uses the default managed providers.
export function getRegionalProviders(area: AgoraArea): RegionalProviders | null {
  if (area !== Area.CN) return null;

  const read = (name: string) => process.env[name]?.trim() ?? '';
  const providers: RegionalProviders = {
    llmApiKey: read('LLM_API_KEY'),
    llmUrl: read('LLM_URL') || REGIONAL_LLM_URL,
    llmModel: read('LLM_MODEL') || REGIONAL_LLM_MODEL,
    ttsApiKey: read('TTS_API_KEY'),
    ttsModel: read('TTS_MODEL') || REGIONAL_TTS_MODEL,
    ttsVoiceId: read('TTS_VOICE_ID') || REGIONAL_TTS_VOICE_ID,
  };

  const missing = [
    !providers.llmApiKey && 'LLM_API_KEY',
    !providers.ttsApiKey && 'TTS_API_KEY',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `This AGORA_AREA uses your own provider keys; set ${missing.join(' and ')} in .env.local`,
    );
  }
  return providers;
}
