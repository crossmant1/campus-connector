'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import LogoutButton from '@/components/LogoutButton';
import api from '@/lib/api';
import { getSocket, initializeSocket } from '@/lib/socket';
import type { Socket } from 'socket.io-client';

interface OtherUser {
  id: string;
  name: string;
  profile_picture: string | null;
}

interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  group_name: string | null;
  last_message: string | null;
  last_message_time: string | null;
  unread_count: string | number;
  other_user: OtherUser | null;
}

interface ChatMessage {
  id: string;
  conversation_id?: string;
  sender_id: string;
  content: string;
  created_at: string;
  sender_name?: string;
  pending?: boolean;
}

function currentSocket(): Socket | null {
  try {
    return getSocket();
  } catch {
    const token = localStorage.getItem('accessToken');
    if (!token) {
      return null;
    }
    return initializeSocket(token);
  }
}

function conversationTitle(conversation: ConversationSummary) {
  if (conversation.type === 'group') {
    return conversation.group_name || 'Study group';
  }
  return conversation.other_user?.name || 'Direct message';
}

function formatTime(value: string | null) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface SavedSocketMessage {
  id: string;
  conversation_id?: string;
  sender_id: string;
  content: string;
  created_at: string;
  sender?: { name?: string };
  sender_name?: string;
}

interface SendAck {
  code?: string;
  message?: string | SavedSocketMessage;
}

function fromSocket(message: {
  id: string;
  conversation_id?: string;
  sender_id: string;
  content: string;
  created_at: string;
  sender?: { name?: string };
  sender_name?: string;
}): ChatMessage {
  return {
    id: message.id,
    conversation_id: message.conversation_id,
    sender_id: message.sender_id,
    content: message.content,
    created_at: message.created_at,
    sender_name: message.sender?.name || message.sender_name,
  };
}

function ConversationList({
  conversations,
  activeId,
  loading,
  error,
}: {
  conversations: ConversationSummary[];
  activeId?: string;
  loading: boolean;
  error: string | null;
}) {
  if (loading) {
    return <p className="text-sm text-gray-500">Loading conversations...</p>;
  }
  if (error) {
    return (
      <p className="text-sm text-red-600" role="alert">
        {error}
      </p>
    );
  }
  if (conversations.length === 0) {
    return <p className="text-sm text-gray-500">No conversations yet</p>;
  }

  return (
    <ul className="divide-y">
      {conversations.map((conversation) => {
        const unread = conversation.id === activeId ? 0 : Number(conversation.unread_count || 0);
        const selected = conversation.id === activeId;
        return (
          <li key={conversation.id}>
            <Link
              href={`/messages/${conversation.id}`}
              className={`block px-4 py-3 hover:bg-gray-50 ${selected ? 'bg-primary/5' : ''}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{conversationTitle(conversation)}</p>
                  <p className="truncate text-sm text-gray-500">
                    {conversation.last_message || 'No messages yet'}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xs text-gray-400">{formatTime(conversation.last_message_time)}</p>
                  {unread > 0 && (
                    <span className="mt-1 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-primary px-1.5 text-xs text-white">
                      {unread}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function MessageThread({
  conversationId,
  title,
}: {
  conversationId: string;
  title: string;
}) {
  const { user } = useAuthStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingRef = useRef(false);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const socket = currentSocket();

    const load = async () => {
      try {
        const response = await api.get(`/messages/conversations/${conversationId}/messages`);
        if (!cancelled) {
          setMessages(response.data.messages || []);
          setError(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setMessages([]);
          setError(err?.response?.data?.error || 'Could not load messages.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    load();

    const onMessage = (message: ChatMessage & { sender?: { name?: string } }) => {
      if (message.conversation_id && message.conversation_id !== conversationId) {
        return;
      }
      const normalized = fromSocket(message);
      setMessages((current) => {
        if (current.some((item) => item.id === normalized.id)) {
          return current;
        }
        const withoutPending = current.filter(
          (item) =>
            !(
              item.pending &&
              item.content === normalized.content &&
              (item.sender_id === normalized.sender_id || !item.sender_id)
            )
        );
        return [...withoutPending, normalized];
      });
      setTyping(false);
    };

    const onTyping = (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId === conversationId && payload.userId !== user?.id) {
        setTyping(true);
      }
    };

    const onStopTyping = (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId === conversationId && payload.userId !== user?.id) {
        setTyping(false);
      }
    };

    const onError = (payload: { code?: string; message?: string } | Error) => {
      if (payload instanceof Error || payload?.code !== 'send_failed' || typeof payload.message !== 'string') {
        return;
      }
      setSendError(payload.message);
    };

    if (socket) {
      socket.emit('join_conversation', { conversationId });
      socket.on('new_message', onMessage);
      socket.on('user_typing', onTyping);
      socket.on('user_stop_typing', onStopTyping);
      socket.on('error', onError);
    }

    return () => {
      cancelled = true;
      if (stopTimer.current) {
        clearTimeout(stopTimer.current);
      }
      if (socket) {
        socket.emit('stop_typing', { conversationId });
        socket.emit('leave_conversation', { conversationId });
        socket.off('new_message', onMessage);
        socket.off('user_typing', onTyping);
        socket.off('user_stop_typing', onStopTyping);
        socket.off('error', onError);
      }
    };
  }, [conversationId, user?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, typing]);

  const onDraftChange = (value: string) => {
    setDraft(value);
    const socket = currentSocket();
    if (!socket) {
      return;
    }
    if (!typingRef.current) {
      typingRef.current = true;
      socket.emit('typing', { conversationId });
    }
    if (stopTimer.current) {
      clearTimeout(stopTimer.current);
    }
    stopTimer.current = setTimeout(() => {
      typingRef.current = false;
      socket.emit('stop_typing', { conversationId });
    }, 1500);
  };

  const sendMessage = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      return;
    }
    const socket = currentSocket();
    if (!socket) {
      setSendError('Not connected. Refresh and try again.');
      return;
    }

    const localId = `local-${Date.now()}`;
    setMessages((current) => [
      ...current,
      {
        id: localId,
        conversation_id: conversationId,
        sender_id: user?.id || '',
        content: text,
        created_at: new Date().toISOString(),
        pending: true,
      },
    ]);
    setDraft('');
    setSendError(null);
    typingRef.current = false;
    if (stopTimer.current) {
      clearTimeout(stopTimer.current);
    }
    socket.emit('stop_typing', { conversationId });
    socket.emit('send_message', { conversationId, content: text }, (response?: SendAck) => {
      if (!response || response.code === 'send_failed' || !response.message || typeof response.message === 'string') {
        setSendError(typeof response?.message === 'string' ? response.message : 'Failed to send message');
        setMessages((current) => current.filter((item) => item.id !== localId));
        return;
      }
      const normalized = fromSocket(response.message);
      setMessages((current) => {
        if (current.some((item) => item.id === normalized.id)) {
          return current.filter((item) => item.id !== localId);
        }
        return current.map((item) => (item.id === localId ? normalized : item));
      });
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b px-4 py-3">
        <Link href="/messages" className="mb-1 inline-block text-sm text-primary hover:text-primary/80 md:hidden">
          Back
        </Link>
        <h2 className="font-medium text-gray-900">{title}</h2>
        {typing && <p className="text-xs text-gray-500">Typing...</p>}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {loading ? (
          <p className="text-sm text-gray-500">Loading messages...</p>
        ) : error ? (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-gray-500">No messages yet. Say hello.</p>
        ) : (
          messages.map((message) => {
            const mine = message.sender_id === user?.id || message.pending;
            return (
              <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${
                    mine ? 'bg-primary text-white' : 'bg-gray-100 text-gray-900'
                  }`}
                >
                  {!mine && message.sender_name && (
                    <p className="mb-1 text-xs font-medium text-gray-500">{message.sender_name}</p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{message.content}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={sendMessage} className="border-t px-4 py-3">
        {sendError && (
          <p className="mb-2 text-sm text-red-600" role="alert">
            {sendError}
          </p>
        )}
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            placeholder="Write a message"
            aria-label="Write a message"
            className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </form>
    </div>
  );
}

export default function MessagesShell({ conversationId }: { conversationId?: string }) {
  const { user, fetchCurrentUser } = useAuthStore();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCurrentUser();
  }, [fetchCurrentUser]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const response = await api.get('/messages/conversations');
        if (!cancelled) {
          setConversations(response.data.conversations || []);
          setError(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.response?.data?.error || 'Could not load conversations.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const active = conversations.find((conversation) => conversation.id === conversationId);
  const title = active ? conversationTitle(active) : 'Conversation';

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <Link href="/dashboard" className="text-2xl font-bold text-primary">
                CampusConnect
              </Link>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden text-gray-700 sm:inline">Welcome, {user?.name}</span>
              <Link
                href="/messages"
                className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
              >
                Messages
              </Link>
              <Link
                href="/profile"
                className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
              >
                My Profile
              </Link>
              <LogoutButton />
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="flex h-[calc(100vh-8.5rem)] overflow-hidden rounded-lg bg-white shadow">
          <aside className={`${conversationId ? 'hidden md:block' : 'block'} w-full border-r md:w-80`}>
            <div className="border-b px-4 py-3">
              <h1 className="text-lg font-medium text-gray-900">Messages</h1>
            </div>
            <div className="h-[calc(100%-3.25rem)] overflow-y-auto">
              <ConversationList
                conversations={conversations}
                activeId={conversationId}
                loading={loading}
                error={error}
              />
            </div>
          </aside>

          <section className={`${conversationId ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
            {conversationId ? (
              <MessageThread key={conversationId} conversationId={conversationId} title={title} />
            ) : (
              <div className="flex flex-1 items-center justify-center px-6 text-sm text-gray-500">
                Select a conversation
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
