'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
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
                  <li key={suggestion.id} className="py-3">
                    <p className="font-medium text-gray-900">{suggestion.name}</p>
                    <p className="text-sm text-gray-500">{suggestion.department}</p>
                    <p className="text-xs text-primary">{suggestion.matchScore}% match</p>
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
