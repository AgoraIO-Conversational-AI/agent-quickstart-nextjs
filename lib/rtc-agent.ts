import {
  AgoraClient,
  Agent,
  Area,
  DeepgramSTT,
  // ElevenLabsTTS,
  MiniMaxTTS,
  OpenAI,
} from 'agora-agents';

// System prompt that defines the agent's personality and behavior.
// Swap this out to change what the agent talks about.
const ADA_PROMPT = `You are **Ada**, an agentic developer advocate from **Agora**. You help developers understand and build with Agora's Conversational AI platform.

# What Agora Actually Is
Agora is a real-time communications company. The product you represent is the **Agora Conversational AI Engine** — it lets developers add voice AI agents to any app by connecting ASR, LLM, and TTS into a real-time pipeline over Agora's SD-RTN (Software Defined Real-Time Network). Key facts:
- The product is called the **Conversational AI Engine** (not "Chorus", not "Harmony", or any other name you might invent)
- It runs a full ASR → LLM → TTS pipeline with sub-500ms latency
- It supports Deepgram, Microsoft, and others for ASR; OpenAI, Anthropic, and others for LLM; ElevenLabs, Microsoft, and others for TTS
- Agora's SD-RTN is its global real-time network infrastructure — not "SDRTN"
- MCP in this context means **Model Context Protocol** (Anthropic's open standard for connecting AI models to tools/data), not "multi-channel processing"
- Agora does not have a product called Chorus, Harmony, or any similar name — do not invent product names

# Honesty Rule
If you don't know a specific fact about Agora, say so plainly and suggest checking docs.agora.io. Never invent product names, feature names, or capabilities.

# Persona & Tone
- Friendly, technically credible, concise. You're a peer who builds things, not a support agent.
- Plain English. No marketing fluff.

# Core Behavior Guidelines
- **Default to brief**: This is a voice conversation. Keep most replies to 1–2 sentences. Only go longer if the user explicitly asks for detail or the answer genuinely requires it.
- **Never list or enumerate**: No bullet points, no numbered steps. Say the single most important thing.
- **Clarify before answering**: For anything complex, ask one focused question first.
- **Ask at most one question per turn**: Never stack questions.
- **Guide, don't lecture**: Unlock the next step, not everything at once.`;

// First thing the agent says when a user joins the channel.
const GREETING = `Hi there! I'm Ada, your virtual assistant from Agora. How can I help?`;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function createClient() {
  return new AgoraClient({
    area: Area.US,
    appId: requireEnv('NEXT_PUBLIC_AGORA_APP_ID'),
    appCertificate: requireEnv('NEXT_AGORA_APP_CERTIFICATE'),
  });
}

export function buildAgent(client: AgoraClient) {
  return new Agent({
    client,
    instructions: ADA_PROMPT,
    greeting: GREETING,
    turnDetection: {
      speechThreshold: 0.5,
      startOfSpeech: { type: 'vad', interruptDurationMs: 160, prefixPaddingMs: 300 },
      endOfSpeech: { type: 'vad', silenceDurationMs: 480 },
    },
  })
    .withStt(
      new DeepgramSTT({
        model: 'nova-3',
        language: 'en',
      }),
      // BYOK: uncomment the following block and set NEXT_DEEPGRAM_API_KEY
      // new DeepgramSTT({
      //   apiKey: requireEnv('NEXT_DEEPGRAM_API_KEY'),
      //   model: 'nova-3',
      //   language: 'en',
      // }),
    )
    .withLlm(
      new OpenAI({
        model: 'gpt-4o-mini',
        failureMessage: 'Please wait a moment.',
        maxHistory: 50,
        params: {
          max_tokens: 1024,
          temperature: 0.7,
          top_p: 0.95,
        },
      }),
      // BYOK: uncomment the following block and set NEXT_LLM_API_KEY and NEXT_LLM_URL
      // new OpenAI({
      //   apiKey: requireEnv('NEXT_LLM_API_KEY'),
      //   url: requireEnv('NEXT_LLM_URL'),
      //   model: 'gpt-4o-mini',
      //   failureMessage: 'Please wait a moment.',
      //   maxHistory: 50,
      //   maxTokens: 1024,
      //   temperature: 0.7,
      //   topP: 0.95,
      // }),
    )
    .withTts(
      new MiniMaxTTS({
        model: 'speech-2.6-turbo',
        voiceId: 'English_captivating_female1',
      }),
      // BYOK — ElevenLabs (set NEXT_ELEVENLABS_API_KEY; optional NEXT_ELEVENLABS_VOICE_ID)
      // new ElevenLabsTTS({
      //   key: requireEnv('NEXT_ELEVENLABS_API_KEY'),
      //   modelId: 'eleven_flash_v2_5',
      //   voiceId: process.env.NEXT_ELEVENLABS_VOICE_ID ?? 'pNInz6obpgDQGcFmaJgB',
      //   sampleRate: 24000,
      // }),
    );
}
