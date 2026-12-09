'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api/client';
import { Calendar, Check, X } from 'lucide-react';
import Link from 'next/link';

interface EventInvitation {
  id: number;
  event: {
    id: number;
    title: string;
    starts_at: string;
    location_name: string;
  };
  inviter: {
    name: string;
  };
  status: string;
  created_at: string;
}

export default function EventInvitationsList() {
  const { token } = useAuth();
  const [invitations, setInvitations] = useState<EventInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState<number | null>(null);

  // "Your invitations" is account state: anonymous visitors (this widget also renders on the
  // PUBLIC /events page) get no fetch and no widget at all — a fetch here 401'd and console-noised
  // on every logged-out page view.
  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    fetchInvitations();
  }, [token]);

  const fetchInvitations = async () => {
    try {
      const response = await api.get<EventInvitation[]>('/events/invitations');
      setInvitations(Array.isArray(response) ? response : response ? (response as any).data || [] : []);
    } catch (error) {
      console.error('Failed to fetch invitations', error);
    } finally {
      setLoading(false);
    }
  };

  const handleRespond = async (id: number, status: 'accepted' | 'declined') => {
    setProcessing(id);
    try {
      await api.post(`/events/invitations/${id}/respond`, { status });
      setInvitations(invitations.filter((inv) => inv.id !== id));
    } catch (error) {
      console.error('Failed to respond to invitation', error);
    } finally {
      setProcessing(null);
    }
  };

  if (!token) return null;
  if (loading) return <div className="p-4 text-center">Loading invitations...</div>;
  if (invitations.length === 0) return null;

  return (
    <div className="bg-card dark:bg-card rounded-lg shadow-sm border border-border dark:border-border mb-6">
      <div className="p-4 border-b border-border dark:border-border">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Calendar className="w-5 h-5 text-purple-600" />
          Event Invitations
          <span className="bg-purple-100 text-purple-800 text-xs px-2 py-0.5 rounded-full">
            {invitations.length}
          </span>
        </h2>
      </div>
      <div className="divide-y divide-gray-200 dark:divide-gray-700">
        {(Array.isArray(invitations) ? invitations : []).map((invitation) => (
          <div key={invitation.id} className="p-4 flex items-center justify-between">
            <div>
              <p className="font-medium text-foreground dark:text-foreground">
                <span className="font-bold">{invitation.inviter?.name || 'A member'}</span> invited you to{' '}
                {invitation.event ? (
                  <Link href={`/events/${invitation.event.id}`} className="text-purple-600 hover:underline">
                    {invitation.event.title}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">an event</span>
                )}
              </p>
              {invitation.event && (
                <p className="text-sm text-muted-foreground dark:text-muted-foreground mt-1">
                  {invitation.event.starts_at ? new Date(invitation.event.starts_at).toLocaleDateString() : 'Upcoming'} • {invitation.event.location_name || 'TBA'}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button"
                onClick={() => handleRespond(invitation.id, 'accepted')}
                disabled={processing === invitation.id}
                className="p-2 bg-green-100 text-green-600 rounded-full hover:bg-green-200 disabled:opacity-50"
                title="Accept"
              >
                <Check className="w-5 h-5" />
              </button>
              <button type="button"
                onClick={() => handleRespond(invitation.id, 'declined')}
                disabled={processing === invitation.id}
                className="p-2 bg-red-100 text-red-600 rounded-full hover:bg-red-200 disabled:opacity-50"
                title="Decline"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
