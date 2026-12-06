'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/authStore';
import LogoutButton from '@/components/LogoutButton';
import api from '@/lib/api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface CourseOption {
  id: string;
  code: string;
  name: string;
}

interface AvailabilityBlock {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

interface Interest {
  id?: string;
  name: string;
}

function apiErrorMessage(error: any, fallback: string) {
  const data = error?.response?.data;
  return data?.details?.[0]?.msg || data?.error || fallback;
}

function normalizeTime(value: string) {
  return value ? value.slice(0, 5) : '';
}

function parseAvailability(value: unknown): AvailabilityBlock[] {
  const blocks = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(blocks)) return [];
  return blocks.map((block) => ({
    dayOfWeek: Number(block.dayOfWeek),
    startTime: normalizeTime(String(block.startTime || '')),
    endTime: normalizeTime(String(block.endTime || '')),
  }));
}

export default function ProfilePage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading, fetchCurrentUser } = useAuthStore();
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [university, setUniversity] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [selectedCourses, setSelectedCourses] = useState<CourseOption[]>([]);
  const [catalog, setCatalog] = useState<CourseOption[]>([]);
  const [courseQuery, setCourseQuery] = useState('');
  const [blocks, setBlocks] = useState<AvailabilityBlock[]>([]);
  const [interests, setInterests] = useState<Interest[]>([]);
  const [interestName, setInterestName] = useState('');
  const [pageError, setPageError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [formError, setFormError] = useState('');
  const [interestError, setInterestError] = useState('');
  const [success, setSuccess] = useState('');
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [isPageLoading, setIsPageLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isAddingInterest, setIsAddingInterest] = useState(false);

  useEffect(() => {
    fetchCurrentUser();
  }, [fetchCurrentUser]);

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || !user?.id) {
      router.push('/login');
      return;
    }

    let cancelled = false;

    const loadProfile = async () => {
      setIsPageLoading(true);
      setPageError('');
      setProfileLoaded(false);
      try {
        const response = await api.get(`/profile/${user.id}`);
        if (cancelled) return;
        const profile = response.data.profile;
        setName(profile.name || '');
        setDepartment(profile.department || '');
        setUniversity(profile.university || '');
        setGraduationYear(profile.graduation_year ? String(profile.graduation_year) : '');
        setSelectedCourses(
          (profile.courses || []).map((course: CourseOption) => ({
            id: course.id,
            code: course.code,
            name: course.name,
          }))
        );
        setBlocks(parseAvailability(profile.weekly_availability));
        setInterests(profile.interests || []);
        setProfileLoaded(true);
      } catch (error: any) {
        if (!cancelled) {
          setProfileLoaded(false);
          setPageError(apiErrorMessage(error, 'Could not load your profile.'));
        }
      } finally {
        if (!cancelled) setIsPageLoading(false);
      }
    };

    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, loadAttempt, router, user?.id]);

  useEffect(() => {
    if (!isAuthenticated) return;

    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const response = await api.get('/courses', {
          params: { q: courseQuery },
        });
        if (!cancelled) {
          setCatalog(response.data.courses || []);
          setCatalogError('');
        }
      } catch (error: any) {
        if (!cancelled) {
          setCatalogError(apiErrorMessage(error, 'Could not load courses.'));
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [courseQuery, isAuthenticated]);

  const reloadProfile = async (userId: string) => {
    const response = await api.get(`/profile/${userId}`);
    const profile = response.data.profile;
    setName(profile.name || '');
    setDepartment(profile.department || '');
    setUniversity(profile.university || '');
    setGraduationYear(profile.graduation_year ? String(profile.graduation_year) : '');
    setSelectedCourses(
      (profile.courses || []).map((course: CourseOption) => ({
        id: course.id,
        code: course.code,
        name: course.name,
      }))
    );
    setBlocks(parseAvailability(profile.weekly_availability));
    setInterests(profile.interests || []);
  };

  const toggleCourse = (course: CourseOption) => {
    setSuccess('');
    setSelectedCourses((current) =>
      current.some((selected) => selected.id === course.id)
        ? current.filter((selected) => selected.id !== course.id)
        : [...current, { id: course.id, code: course.code, name: course.name }]
    );
  };

  const updateBlock = (index: number, patch: Partial<AvailabilityBlock>) => {
    setSuccess('');
    setBlocks((current) =>
      current.map((block, blockIndex) => (blockIndex === index ? { ...block, ...patch } : block))
    );
  };

  const handleAddInterest = async (event: FormEvent) => {
    event.preventDefault();
    setInterestError('');
    setSuccess('');
    const trimmed = interestName.trim();
    if (!trimmed) {
      setInterestError('Enter an interest name.');
      return;
    }
    if (interests.some((interest) => interest.name.toLowerCase() === trimmed.toLowerCase())) {
      setInterestError('That interest is already on your profile.');
      return;
    }

    setIsAddingInterest(true);
    try {
      await api.post('/profile/interests', { interestName: trimmed });
      setInterests((current) => [...current, { name: trimmed }]);
      setInterestName('');
    } catch (error: any) {
      setInterestError(apiErrorMessage(error, 'Could not add that interest.'));
    } finally {
      setIsAddingInterest(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user?.id || !profileLoaded) return;

    setFormError('');
    setSuccess('');
    setIsSaving(true);
    try {
      await api.put('/profile', {
        name,
        department,
        university,
        graduation_year: graduationYear ? Number(graduationYear) : undefined,
        courseIds: selectedCourses.map((course) => course.id),
        weeklyAvailability: blocks.map((block) => ({
          dayOfWeek: Number(block.dayOfWeek),
          startTime: block.startTime,
          endTime: block.endTime,
        })),
      });
    } catch (error: any) {
      setFormError(apiErrorMessage(error, 'Could not save your profile.'));
      setIsSaving(false);
      return;
    }

    try {
      await reloadProfile(user.id);
      setSuccess('Profile saved.');
    } catch {
      setSuccess('Profile saved, but it could not be reloaded.');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading || isPageLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p>Loading...</p>
      </div>
    );
  }

  const selectedIds = new Set(selectedCourses.map((course) => course.id));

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
              <Link href="/dashboard" className="text-sm text-primary hover:text-primary/80">
                Dashboard
              </Link>
              <Link
                href="/messages"
                className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
              >
                Messages
              </Link>
              <LogoutButton />
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">My Profile</h1>

        {!profileLoaded && (
          <div className="space-y-4">
            <p className="text-sm text-red-600" role="alert">
              {pageError || 'Could not load your profile.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setIsPageLoading(true);
                setLoadAttempt((attempt) => attempt + 1);
              }}
              className="inline-flex justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90"
            >
              Retry
            </button>
          </div>
        )}

        {profileLoaded && (
        <form onSubmit={handleSubmit} className="space-y-6">
          <section className="bg-white shadow rounded-lg p-6 space-y-4">
            <h2 className="text-lg font-medium text-gray-900">About you</h2>
            <div>
              <label htmlFor="name" className="block text-sm font-medium text-gray-700">
                Name
              </label>
              <input
                id="name"
                value={name}
                onChange={(event) => {
                  setSuccess('');
                  setName(event.target.value);
                }}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="department" className="block text-sm font-medium text-gray-700">
                Major
              </label>
              <input
                id="department"
                value={department}
                onChange={(event) => {
                  setSuccess('');
                  setDepartment(event.target.value);
                }}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="graduation-year" className="block text-sm font-medium text-gray-700">
                Graduation year
              </label>
              <input
                id="graduation-year"
                type="number"
                min={2000}
                max={2050}
                value={graduationYear}
                onChange={(event) => {
                  setSuccess('');
                  setGraduationYear(event.target.value);
                }}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="university" className="block text-sm font-medium text-gray-700">
                University
              </label>
              <input
                id="university"
                value={university}
                onChange={(event) => {
                  setSuccess('');
                  setUniversity(event.target.value);
                }}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </section>

          <section className="bg-white shadow rounded-lg p-6 space-y-4">
            <h2 className="text-lg font-medium text-gray-900">Courses</h2>
            {selectedCourses.length === 0 ? (
              <p className="text-sm text-gray-500">No courses selected.</p>
            ) : (
              <ul className="space-y-2">
                {selectedCourses.map((course) => (
                  <li key={course.id} className="flex items-center justify-between text-sm">
                    <span>
                      <span className="font-medium">{course.code}</span> {course.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleCourse(course)}
                      className="text-primary hover:text-primary/80"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div>
              <label htmlFor="course-search" className="block text-sm font-medium text-gray-700">
                Search the catalog
              </label>
              <input
                id="course-search"
                value={courseQuery}
                onChange={(event) => setCourseQuery(event.target.value)}
                placeholder="Code, name, or department"
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            {catalogError && (
              <p className="text-sm text-red-600" role="alert">
                {catalogError}
              </p>
            )}
            <ul className="max-h-64 overflow-y-auto divide-y border rounded-md">
              {catalog.length === 0 ? (
                <li className="px-3 py-2 text-sm text-gray-500">No courses match that search.</li>
              ) : (
                catalog.map((course) => (
                  <li key={course.id} className="px-3 py-2">
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(course.id)}
                        onChange={() => toggleCourse(course)}
                        className="mt-1"
                      />
                      <span>
                        <span className="font-medium">{course.code}</span> {course.name}
                      </span>
                    </label>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="bg-white shadow rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-medium text-gray-900">Weekly availability</h2>
              <button
                type="button"
                onClick={() => {
                  setSuccess('');
                  setBlocks((current) => [
                    ...current,
                    { dayOfWeek: 1, startTime: '09:00', endTime: '10:00' },
                  ]);
                }}
                className="text-sm text-primary hover:text-primary/80"
              >
                Add block
              </button>
            </div>
            {blocks.length === 0 ? (
              <p className="text-sm text-gray-500">Add at least one time you can meet.</p>
            ) : (
              <ul className="space-y-3">
                {blocks.map((block, index) => (
                  <li key={index} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                    <div>
                      <label htmlFor={`day-${index}`} className="block text-sm font-medium text-gray-700">
                        Day
                      </label>
                      <select
                        id={`day-${index}`}
                        value={block.dayOfWeek}
                        onChange={(event) =>
                          updateBlock(index, { dayOfWeek: Number(event.target.value) })
                        }
                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                      >
                        {DAYS.map((day, dayIndex) => (
                          <option key={day} value={dayIndex}>
                            {day}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`start-${index}`} className="block text-sm font-medium text-gray-700">
                        Start
                      </label>
                      <input
                        id={`start-${index}`}
                        type="time"
                        value={block.startTime}
                        onChange={(event) => updateBlock(index, { startTime: event.target.value })}
                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor={`end-${index}`} className="block text-sm font-medium text-gray-700">
                        End
                      </label>
                      <input
                        id={`end-${index}`}
                        type="time"
                        value={block.endTime}
                        onChange={(event) => updateBlock(index, { endTime: event.target.value })}
                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSuccess('');
                        setBlocks((current) => current.filter((_, blockIndex) => blockIndex !== index));
                      }}
                      className="text-sm text-primary hover:text-primary/80 sm:mb-2"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {formError && (
            <p className="text-sm text-red-600" role="alert">
              {formError}
            </p>
          )}
          {success && (
            <p className="text-sm text-green-700" role="status">
              {success}
            </p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save profile'}
          </button>
        </form>
        )}

        {profileLoaded && (
        <section className="bg-white shadow rounded-lg p-6 space-y-4 mt-6">
          <h2 className="text-lg font-medium text-gray-900">Interests</h2>
          {interests.length === 0 ? (
            <p className="text-sm text-gray-500">No interests yet.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {interests.map((interest) => (
                <li
                  key={interest.id || interest.name}
                  className="rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700"
                >
                  {interest.name}
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleAddInterest} className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1">
              <label htmlFor="interest-name" className="sr-only">
                Interest
              </label>
              <input
                id="interest-name"
                value={interestName}
                onChange={(event) => setInterestName(event.target.value)}
                placeholder="Add an interest"
                className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={isAddingInterest}
              className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              {isAddingInterest ? 'Adding...' : 'Add interest'}
            </button>
          </form>
          {interestError && (
            <p className="text-sm text-red-600" role="alert">
              {interestError}
            </p>
          )}
        </section>
        )}
      </main>
    </div>
  );
}
