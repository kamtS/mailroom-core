import type { ChatMessage, ChatSpace } from '../../core/chat.js';

interface RawSpace {
  name?: string;
  displayName?: string;
  type?: string;
  spaceType?: string;
  singleUserBotDm?: boolean;
}

interface RawSender {
  displayName?: string;
}

interface RawThread {
  name?: string;
}

interface RawChatMessage {
  name?: string;
  createTime?: string;
  text?: string;
  sender?: RawSender;
  thread?: RawThread;
  space?: { name?: string };
}

export function parseSpace(raw: RawSpace): ChatSpace | null {
  if (!raw.name) return null;
  // Direct messages carry no displayName, and spaceType supersedes the deprecated type field.
  const type = raw.spaceType ?? raw.type;
  const displayName = raw.displayName || (type === 'DIRECT_MESSAGE' || type === 'DM' ? 'Direct message' : 'Unnamed space');
  return { name: raw.name, displayName, type };
}

export function parseMessage(raw: RawChatMessage): ChatMessage | null {
  if (!raw.name || !raw.text) return null;
  const spaceName = raw.space?.name ?? raw.name.split('/messages/')[0];
  if (!spaceName) return null;
  const createTime = raw.createTime ? new Date(raw.createTime) : new Date(0);
  if (Number.isNaN(createTime.getTime())) return null;
  return {
    name: raw.name,
    spaceName,
    threadName: raw.thread?.name,
    createTime,
    senderDisplayName: raw.sender?.displayName ?? '',
    text: raw.text,
  };
}