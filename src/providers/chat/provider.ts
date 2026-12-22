import type { Capability } from '../../core/capabilities.js';
import type { ChatMessage, ChatMessagePage, ChatReader, ChatSpacePage } from '../../core/chat.js';
import { MAILBOX_MAX_PAGE_SIZE, ProviderError, type PageRequest } from '../../core/types.js';
import type { AccessTokenSource } from '../gmail/client.js';
import { ChatClient } from './client.js';
import { parseMessage, parseSpace } from './parse.js';

const CHAT_CAPABILITY: Capability = 'chat_read';
const CHAT_MAX_PAGE = 1000;

interface ListSpacesResponse {
  spaces?: unknown[];
  nextPageToken?: string;
}

interface ListMessagesResponse {
  messages?: unknown[];
  nextPageToken?: string;
}

const SPACE_NAME = /^spaces\/[A-Za-z0-9_-]{1,128}$/;
const MESSAGE_NAME = /^spaces\/[A-Za-z0-9_-]{1,128}\/messages\/[A-Za-z0-9_.-]{1,256}$/;

function assertSpaceName(name: string): void {
  if (!SPACE_NAME.test(name)) throw new ProviderError('unsupported', 'Invalid space name.');
}

async function requireChat(tokens: AccessTokenSource): Promise<void> {
  await tokens.getAccessToken();
  if (!tokens.assertCapability) throw new ProviderError('unsupported', 'Chat read is unavailable for this mailbox.');
  tokens.assertCapability(CHAT_CAPABILITY);
}

export class GoogleChatProvider implements ChatReader {
  constructor(private readonly client: ChatClient, private readonly tokens: AccessTokenSource) {}

  async listSpaces(page: PageRequest): Promise<ChatSpacePage> {
    await requireChat(this.tokens);
    const result = await this.client.get<ListSpacesResponse>('spaces', {
      pageSize: Math.min(page.pageSize, CHAT_MAX_PAGE, MAILBOX_MAX_PAGE_SIZE),
      pageToken: page.cursor,
    }, page.signal);
    const spaces = (result?.spaces ?? []).map((item) => parseSpace(item as Parameters<typeof parseSpace>[0])).filter((item): item is NonNullable<typeof item> => item !== null);
    return { spaces, nextCursor: result?.nextPageToken || undefined };
  }

  async listMessages(spaceName: string, filter: string | undefined, page: PageRequest): Promise<ChatMessagePage> {
    await requireChat(this.tokens);
    assertSpaceName(spaceName);
    const result = await this.client.get<ListMessagesResponse>(`${spaceName}/messages`, {
      pageSize: Math.min(page.pageSize, CHAT_MAX_PAGE, MAILBOX_MAX_PAGE_SIZE),
      pageToken: page.cursor,
      filter,
    }, page.signal);
    const messages = (result?.messages ?? []).map((item) => parseMessage(item as Parameters<typeof parseMessage>[0])).filter((item): item is ChatMessage => item !== null);
    return { messages, nextCursor: result?.nextPageToken || undefined };
  }

  async getMessage(name: string, signal?: AbortSignal): Promise<ChatMessage | null> {
    await requireChat(this.tokens);
    if (!MESSAGE_NAME.test(name) || name.split('/').includes('..')) throw new ProviderError('unsupported', 'Invalid message name.');
    const raw = await this.client.get<Parameters<typeof parseMessage>[0]>(name, {}, signal);
    return raw ? parseMessage(raw) : null;
  }
}