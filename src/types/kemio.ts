export type KemioTier = 'fast' | 'balanced' | 'reasoning';

export type ChatRole = 'user' | 'assistant' | 'system';

export type KemioAppearance = 'dark' | 'light' | 'system';

export type KemioTone = 'natural' | 'concise' | 'detailed' | 'friendly';

export type KemioVoicePreset =
  | 'natural'
  | 'warm'
  | 'crisp'
  | 'deep'
  | 'velour'
  | 'nova'
  | 'sage'
  | 'pulse';

export interface GoogleUserProfile {
  name: string;
  givenName?: string;
  email: string;
  picture?: string;
  sub?: string;
  signedInAt: number;
}

export interface KemioWireMessage {
  role: ChatRole;
  content: string;
}

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  size?: number;
  mimeType?: string;
  dataUrl?: string;
  textContent?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  createdAt: number;
  source?: 'text' | 'live';
  frameDataUrl?: string;
  attachments?: ChatAttachment[];
  model?: string;
  tier?: string;
  audioUrl?: string;
  audioBase64?: string;
  error?: boolean;
  frameNotAccepted?: boolean;
  statusText?: string;
  tools_used?: unknown[];
  artifacts?: unknown[];
  sources?: unknown[];
}

export interface Conversation {
  id: string;
  session_id?: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  order?: number;
}

export interface KemioSettings {
  tier: KemioTier;
  enableThinking: boolean;
  maxTokens: number;
  /** Sends voice_reply: true on POST /chat when true. */
  voiceReply: boolean;
  /** Opt-in flag to use backend POST /tts instead of default browser speechSynthesis. */
  useRouterTts: boolean;
  /** Selected browser speechSynthesis voice URI (empty = browser default). */
  speechVoiceUri: string;
  /** Playback rate for browser speechSynthesis (0.75 - 1.5). */
  speechRate: number;
  /** Show live captions inside Kemio Live overlay. */
  captionsEnabled: boolean;
  /** Automatically interrupt Kemio when the user starts speaking in Live mode. */
  autoBargeIn: boolean;
  /** Automatically capture a camera/screen frame when sending a Live turn while video is active. */
  autoAttachFrame: boolean;
  /** Theme preference for the main workspace (Live overlay always uses high-contrast dark studio). */
  theme: 'light' | 'dark';
  /** User-facing Settings preferences */
  appearance?: KemioAppearance;
  notifyWhenDone?: boolean;
  userName?: string;
  tone?: KemioTone;
  customInstructions?: string;
  voicePreset?: KemioVoicePreset;
  streamResponses?: boolean;
  autoSpeakReplies?: boolean;
}

export const DEFAULT_SETTINGS: KemioSettings = {
  tier: 'balanced',
  enableThinking: false,
  maxTokens: 1024,
  voiceReply: false,
  useRouterTts: false,
  speechVoiceUri: '',
  speechRate: 1.0,
  captionsEnabled: true,
  autoBargeIn: true,
  autoAttachFrame: true,
  theme: 'dark',
  appearance: 'dark',
  notifyWhenDone: false,
  userName: '',
  tone: 'natural',
  customInstructions: '',
  voicePreset: 'natural',
  streamResponses: true,
  autoSpeakReplies: false,
};

export interface KemioChatRequest {
  message: string;
  messages: KemioWireMessage[];
  tier: KemioTier;
  enable_thinking: boolean;
  max_tokens: number;
  voice_reply: boolean;
  /** Optional captured camera/screen frame JPEG data URL. */
  frameDataUrl?: string;
  /** Client-side cap on wire conversation history length (not sent in JSON body). */
  maxHistoryMessages?: number;
}

export interface KemioChatResponse {
  reply: string;
  thinking?: string;
  model?: string;
  tier?: string;
  audioUrl?: string;
  audioBase64?: string;
  frameNotAccepted?: boolean;
  tools_used?: unknown[];
  artifacts?: unknown[];
  sources?: unknown[];
  raw?: unknown;
}

export interface KemioStreamRequest {
  message: string;
  messages: KemioWireMessage[];
  max_tokens?: number;
  temperature?: number;
  deep?: boolean;
  tier?: KemioTier;
  enable_thinking?: boolean;
  voice_reply?: boolean;
  /** Client-side cap on wire conversation history length (not sent in JSON body). */
  maxHistoryMessages?: number;
}

export interface KemioStreamDonePayload {
  reply: string;
  thinking?: string;
  model?: string;
  tier?: string;
  tools_used?: unknown[];
  artifacts?: unknown[];
  sources?: unknown[];
}
