'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import LogoutButton from '@/components/LogoutButton';
import api from '@/lib/api';

interface MatchSuggestion {
  id: string;
  name: string;
  department: string | null;
  matchScore: number;
}

export default function MatchesPage() {
  const { user, fetchCurrentUser } = useAuthStore();
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [profileIncomplete, setProfileIncomplete] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const connectingIdsRef = useRef(new Set<string>());
  const [connectingIds, setConnectingIds] = useState<Set<string>>(() => new Set());
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [connectErrors, setConnectErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    fetchCurrentUser();

    const loadMatches = async () => {
      try {
        const response = await api.get('/matching/suggestions?limit=10');
        setSuggestions(response.data.suggestions || []);
        setMatchError(null);
        setProfileIncomplete(false);
      } catch (error: any) {
        setSuggestions([]);
        setProfileIncomplete(error?.response?.status === 400);
        setMatchError(
          error?.response?.data?.error ||
            'Could not load match suggestions. Sign in again and retry.'
        );
      } finally {
        setIsLoading(false);
      }
    };

    loadMatches();
  }, [fetchCurrentUser]);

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
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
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

      <main className="max-w-3xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Find Study Partners</h1>
        <div className="bg-white shadow rounded-lg">
          <div className="px-4 py-5 sm:p-6">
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
              <p className="text-sm text-gray-500">No suggestions available</p>
            ) : (
              <ul className="divide-y">
                {suggestions.map((suggestion) => (
                  <li key={suggestion.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="font-medium text-gray-900">{suggestion.name}</p>
                      <p className="text-sm text-gray-500">{suggestion.department}</p>
                      <p className="text-xs text-primary">{suggestion.matchScore}% match</p>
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
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
