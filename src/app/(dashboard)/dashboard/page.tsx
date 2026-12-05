'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import api from '@/lib/api';

export default function DashboardPage() {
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

  useEffect(() => {
    fetchCurrentUser();
    fetchDashboardData();
  }, [fetchCurrentUser]);

  const fetchDashboardData = async () => {
    try {
      const [suggestionsRes, groupsRes, eventsRes] = await Promise.allSettled([
        api.get('/matching/suggestions?limit=5'),
        api.get('/groups/user/my-groups'),
        api.get('/events?upcoming=true&limit=5'),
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
              <span className="text-gray-700">Welcome, {user?.name}</span>
              <Link
                href="/profile"
                className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
              >
                My Profile
              </Link>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="px-4 py-6 sm:px-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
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
            <button className="bg-white p-4 rounded-lg shadow hover:shadow-md transition">
              <p className="font-medium">Messages</p>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
