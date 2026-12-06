'use client';

import { useParams } from 'next/navigation';
import MessagesShell from '@/components/messages/MessagesShell';

export default function ConversationPage() {
  const params = useParams<{ conversationId: string }>();
  const conversationId = Array.isArray(params.conversationId)
    ? params.conversationId[0]
    : params.conversationId;

  return <MessagesShell conversationId={conversationId} />;
}
