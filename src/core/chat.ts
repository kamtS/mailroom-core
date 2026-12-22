/** Provider-neutral Google Chat read model. MCP depends on this file, not on a provider. */

import type { PageRequest } from './types.js';

export interface ChatSpace {
  name: string;
  displayName: string;
  type?: string;
}

export interface ChatMessage {
  name: string;
  spaceName: string;
  threadName?: string;
  createTime: Date;
  senderDisplayName: string;
  text: string;
}

export interface ChatSpacePage {
  spaces: ChatSpace[];
  nextCursor?: string;
}

export interface ChatMessagePage {
  messages: ChatMessage[];
  nextCursor?: string;
}

export interface ChatReader {
  listSpaces(page: PageRequest): Promise<ChatSpacePage>;
  listMessages(spaceName: string, filter: string | undefined, page: PageRequest): Promise<ChatMessagePage>;
  getMessage(name: string, signal?: AbortSignal): Promise<ChatMessage | null>;
}