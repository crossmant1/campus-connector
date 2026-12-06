'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/authStore';
import LogoutButton from '@/components/LogoutButton';
import api from '@/lib/api';

interface ConnectionRecord {
  id: string;
  name: string;
  department: string | null;
  user_id?: string;
  connected_user_id?: string;
}

function otherParticipantId(connection: ConnectionRecord, currentUserId?: string) {
  if (!currentUserId || !connection.user_id || !connection.connected_user_id) {
    return null;
  }
  return connection.user_id === currentUserId ? connection.connected_user_id : connection.user_id;
}

export default function DashboardPage() {
  const router = useRouter();
  const { user, fetchCurrentUser } = useAuthStore();
  const [suggestions, setSuggestions] = useState([]);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [profileIncomplete, setProfileIncomplete] = useState(false);
  const [groups, setGroups] = useState([]);
  const [events, setEvents] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const connectingIdsRef = useRef(new Set<string>());
  const [connectingIds, setConnectingIds] = useState<Set<string>>(() => new Set());
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [connectErrors, setConnectErrors] = useState<Record<string, string>>({});
  const [requests, setRequests] = useState<ConnectionRecord[]>([]);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const requestActionIdsRef = useRef(new Set<string>());
  const [requestActionIds, setRequestActionIds] = useState<Set<string>>(() => new Set());
  const [requestErrors, setRequestErrors] = useState<Record<string, string>>({});
  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);
  const openingIdsRef = useRef(new Set<string>());
  const [openingIds, setOpeningIds] = useState<Set<string>>(() => new Set());
  const [messageErrors, setMessageErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    fetchCurrentUser();
    fetchDashboardData();
  }, [fetchCurrentUser]);

  const fetchDashboardData = async () => {
    try {
      const [suggestionsRes, groupsRes, eventsRes, requestsRes, connectionsRes] = await Promise.allSettled([
        api.get('/matching/suggestions?limit=5'),
        api.get('/groups/user/my-groups'),
        api.get('/events?upcoming=true&limit=5'),
        api.get('/connections/pending'),
        api.get('/connections'),
      ]);

      if (suggestionsRes.status === 'fulfilled') {
        setSuggestions(suggestionsRes.value.data.suggestions);
        setMatchError(null);
        setProfileIncomplete(false);
      } else {
        setSuggestions([]);
        const response = suggestionsRes.reason?.response;
        setProfileIncomplete(response?.status === 400);
        setMatchError(
          response?.data?.error || 'Could not load match suggestions. Sign in again and retry.'
        );
      }

      if (groupsRes.status === 'fulfilled') {
        setGroups(groupsRes.value.data.groups);
      }
      if (eventsRes.status === 'fulfilled') {
        setEvents(eventsRes.value.data.events);
      }

      if (requestsRes.status === 'fulfilled') {
        setRequests(requestsRes.value.data.requests || []);
        setRequestsError(null);
      } else {
        setRequestsError(
          requestsRes.reason?.response?.data?.error || 'Could not load connection requests.'
        );
      }

      if (connectionsRes.status === 'fulfilled') {
        setConnections(connectionsRes.value.data.connections || []);
        setConnectionsError(null);
      } else {
        setConnectionsError(
          connectionsRes.reason?.response?.data?.error || 'Could not load connections.'
        );
      }
    } catch (error) {
      console.error('Error fetching dashboard data:', error);
      setMatchError('Could not load match suggestions. Sign in again and retry.');
    } finally {
      setIsLoading(false);
    }
  };

  const connectWith = async (userId: string) => {
    if (connectingIdsRef.current.has(userId)) {
      return;
    }
    connectingIdsRef.current.add(userId);
    setConnectingIds(new Set(connectingIdsRef.current));
    setConnectErrors((current) => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
    try {
      await api.post(`/connections/${userId}`);
      setSentIds((current) => [...current, userId]);
    } catch (error: any) {
      setConnectErrors((current) => ({
        ...current,
        [userId]: error?.response?.data?.error || 'Could not send a connection request.',
      }));
    } finally {
      connectingIdsRef.current.delete(userId);
      setConnectingIds(new Set(connectingIdsRef.current));
    }
  };

  const openConversation = async (connection: ConnectionRecord) => {
    const recipientId = otherParticipantId(connection, user?.id);
    if (!recipientId) {
      setMessageErrors((current) => ({
        ...current,
        [connection.id]: 'Could not open this conversation.',
      }));
      return;
    }
    if (openingIdsRef.current.has(connection.id)) {
      return;
    }
    openingIdsRef.current.add(connection.id);
    setOpeningIds(new Set(openingIdsRef.current));
    setMessageErrors((current) => {
      const next = { ...current };
      delete next[connection.id];
      return next;
    });
    try {
      const response = await api.post('/messages/conversations/direct', { recipientId });
      router.push(`/messages/${response.data.conversationId}`);
    } catch (error: any) {
      setMessageErrors((current) => ({
        ...current,
        [connection.id]: error?.response?.data?.error || 'Could not open this conversation.',
      }));
    } finally {
      openingIdsRef.current.delete(connection.id);
      setOpeningIds(new Set(openingIdsRef.current));
    }
  };

  const respondToRequest = async (connectionId: string, action: 'accept' | 'reject') => {
    if (requestActionIdsRef.current.has(connectionId)) {
      return;
    }
    requestActionIdsRef.current.add(connectionId);
    setRequestActionIds(new Set(requestActionIdsRef.current));
    setRequestErrors((current) => {
      const next = { ...current };
      delete next[connectionId];
      return next;
    });
    try {
      await api.put(`/connections/${connectionId}/${action}`);
      const accepted = requests.find((request) => request.id === connectionId);
      setRequests((current) => current.filter((request) => request.id !== connectionId));
      if (action === 'accept' && accepted) {
        setConnections((current) =>
          current.some((connection) => connection.id === accepted.id)
            ? current
            : [accepted, ...current]
        );
      }
    } catch (error: any) {
      setRequestErrors((current) => ({
        ...current,
        [connectionId]:
          error?.response?.data?.error || `Could not ${action} this connection request.`,
      }));
    } finally {
      requestActionIdsRef.current.delete(connectionId);
      setRequestActionIds(new Set(requestActionIdsRef.current));
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p>Loading...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <h1 className="text-2xl font-bold text-primary">CampusConnect</h1>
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
        <div className="px-4 py-6 sm:px-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="bg-white overflow-hidden shadow rounded-lg">
              <div className="px-4 py-5 sm:p-6">
                <h3 className="text-lg font-medium text-gray-900 mb-4">Connections</h3>
                {connectionsError ? (
                  <p className="text-sm text-red-600" role="alert">
                    {connectionsError}
                  </p>
                ) : connections.length === 0 ? (
                  <p className="text-gray-500 text-sm">No connections yet</p>
                ) : (
                  <div className="space-y-3">
                    {connections.map((connection) => (
                      <div key={connection.id} className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium">{connection.name}</p>
                          <p className="text-sm text-gray-500">{connection.department}</p>
                          {messageErrors[connection.id] && (
                            <p className="mt-1 text-xs text-red-600" role="alert">
                              {messageErrors[connection.id]}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={openingIds.has(connection.id)}
                          onClick={() => openConversation(connection)}
                          className="text-sm text-primary hover:text-primary/80 disabled:opacity-50"
                        >
                          Message
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Suggested Connections */}
            <div className="bg-white overflow-hidden shadow rounded-lg">
              <div className="px-4 py-5 sm:p-6">
                <h3 className="text-lg font-medium text-gray-900 mb-4">
                  Suggested Connections
                </h3>
                {matchError ? (
                  <div className="space-y-3">
                    <p className="text-sm text-red-600" role="alert">
                      {matchError}
                    </p>
                    {profileIncomplete && (
                      <Link href="/profile" className="text-sm font-medium text-primary hover:text-primary/80">
                        Complete your profile
                      </Link>
                    )}
                  </div>
                ) : suggestions.length === 0 ? (
                  <p className="text-gray-500 text-sm">No suggestions available</p>
                ) : (
                  <div className="space-y-3">
                    {suggestions.map((suggestion: any) => (
                      <div key={suggestion.id} className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium">{suggestion.name}</p>
                          <p className="text-sm text-gray-500">{suggestion.department}</p>
                          <p className="text-xs text-primary">
                            {suggestion.matchScore}% match
                          </p>
                          {connectErrors[suggestion.id] && (
                            <p className="mt-1 text-xs text-red-600" role="alert">
                              {connectErrors[suggestion.id]}
                            </p>
                          )}
                        </div>
                        {sentIds.includes(suggestion.id) ? (
                          <span className="text-sm text-gray-500">Request sent</span>
                        ) : (
                          <button
                            type="button"
                            disabled={connectingIds.has(suggestion.id)}
                            onClick={() => connectWith(suggestion.id)}
                            className="text-sm text-primary hover:text-primary/80 disabled:opacity-50"
                          >
                            Connect
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <Link
                  href="/matches"
                  className="mt-4 inline-flex text-sm font-medium text-primary hover:text-primary/80"
                >
                  View more
                </Link>
              </div>
            </div>

            <div className="bg-white overflow-hidden shadow rounded-lg">
              <div className="px-4 py-5 sm:p-6">
                <h3 className="text-lg font-medium text-gray-900 mb-4">Connection requests</h3>
                {requestsError ? (
                  <p className="text-sm text-red-600" role="alert">
                    {requestsError}
                  </p>
                ) : requests.length === 0 ? (
                  <p className="text-gray-500 text-sm">No pending requests</p>
                ) : (
                  <div className="space-y-3">
                    {requests.map((request) => (
                      <div key={request.id} className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium">{request.name}</p>
                          <p className="text-sm text-gray-500">{request.department}</p>
                          {requestErrors[request.id] && (
                            <p className="mt-1 text-xs text-red-600" role="alert">
                              {requestErrors[request.id]}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 gap-3">
                          <button
                            type="button"
                            disabled={requestActionIds.has(request.id)}
                            onClick={() => respondToRequest(request.id, 'accept')}
                            className="text-sm text-primary hover:text-primary/80 disabled:opacity-50"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={requestActionIds.has(request.id)}
                            onClick={() => respondToRequest(request.id, 'reject')}
                            className="text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* My Study Groups */}
            <div className="bg-white overflow-hidden shadow rounded-lg">
              <div className="px-4 py-5 sm:p-6">
                <h3 className="text-lg font-medium text-gray-900 mb-4">My Study Groups</h3>
                {groups.length === 0 ? (
                  <p className="text-gray-500 text-sm">You haven't joined any groups yet</p>
                ) : (
                  <div className="space-y-3">
                    {groups.map((group: any) => (
                      <div key={group.id} className="border-b pb-2">
                        <p className="font-medium">{group.name}</p>
                        <p className="text-sm text-gray-500">{group.course_name}</p>
                        <p className="text-xs text-gray-400">
                          {group.member_count} members
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Upcoming Events */}
            <div className="bg-white overflow-hidden shadow rounded-lg">
              <div className="px-4 py-5 sm:p-6">
                <h3 className="text-lg font-medium text-gray-900 mb-4">Upcoming Events</h3>
                {events.length === 0 ? (
                  <p className="text-gray-500 text-sm">No upcoming events</p>
                ) : (
                  <div className="space-y-3">
                    {events.map((event: any) => (
                      <div key={event.id} className="border-b pb-2">
                        <p className="font-medium">{event.title}</p>
                        <p className="text-sm text-gray-500">{event.location}</p>
                        <p className="text-xs text-gray-400">
                          {new Date(event.event_date).toLocaleDateString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button className="bg-white p-4 rounded-lg shadow hover:shadow-md transition">
              <p className="font-medium">Browse Events</p>
            </button>
            <Link href="/messages" className="bg-white p-4 rounded-lg shadow hover:shadow-md transition">
              <p className="font-medium">Messages</p>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
