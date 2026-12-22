declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
    // Server-side only: your project's Console region (US when unset).
    AGORA_AREA?: string;
    // Provider keys and overrides for Console regions that need your own keys.
    LLM_API_KEY?: string;
    LLM_URL?: string;
    LLM_MODEL?: string;
    TTS_API_KEY?: string;
    TTS_MODEL?: string;
    TTS_VOICE_ID?: string;
  }
}

declare const process: NodeJS.Process;
