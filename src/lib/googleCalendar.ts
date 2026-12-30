import {
  connectGoogleWorkspace,
  disconnectGoogleWorkspace,
  getGoogleWorkspaceAccessToken,
  getGoogleWorkspaceEmail,
  GOOGLE_CALENDAR_SCOPE,
  isGoogleWorkspaceConnected,
  subscribeGoogleWorkspaceState,
} from './googleWorkspace.ts';

export { GOOGLE_CALENDAR_SCOPE };
export const CALENDAR_SCOPES = [GOOGLE_CALENDAR_SCOPE];

export class CalendarAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'CalendarAuthError';
    this.status = status;
  }
}

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  attendees?: Array<{ email: string }>;
}

export interface CreateCalendarEventInput {
  summary: string;
  description?: string;
  location?: string;
  startDateTime: string;
  endDateTime: string;
  attendeeEmail?: string;
}

export function subscribeGoogleCalendarState(cb: () => void): () => void {
  return subscribeGoogleWorkspaceState(cb);
}

export function isGoogleCalendarConnected(): boolean {
  return isGoogleWorkspaceConnected();
}

export function getGoogleCalendarEmail(): string | null {
  return getGoogleWorkspaceEmail();
}

export function getGoogleCalendarAccessToken(): string | null {
  return getGoogleWorkspaceAccessToken();
}

export async function connectGoogleCalendar(): Promise<{
  email: string | null;
  accessToken: string;
}> {
  return connectGoogleWorkspace();
}

export function disconnectGoogleCalendar(): void {
  disconnectGoogleWorkspace();
}

export async function listGoogleCalendarEvents(
  maxResults = 10
): Promise<GoogleCalendarEvent[]> {
  const token = getGoogleWorkspaceAccessToken();
  if (!token) {
    throw new CalendarAuthError('Google Calendar is not connected.', 401);
  }
  const timeMin = new Date().toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(
    timeMin
  )}&maxResults=${Math.min(Math.max(maxResults, 1), 25)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    disconnectGoogleCalendar();
    throw new CalendarAuthError('Your Google Calendar session expired. Please sign in again.', 401);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(body.error?.message || `Failed to load calendar events (${res.status}).`);
  }
  const data = (await res.json()) as { items?: GoogleCalendarEvent[] };
  return Array.isArray(data.items) ? data.items : [];
}

export async function createGoogleCalendarEvent(
  input: CreateCalendarEventInput
): Promise<GoogleCalendarEvent> {
  const token = getGoogleWorkspaceAccessToken();
  if (!token) {
    throw new CalendarAuthError('Google Calendar is not connected.', 401);
  }
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const payload: Record<string, unknown> = {
    summary: input.summary.trim(),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    ...(input.location?.trim() ? { location: input.location.trim() } : {}),
    start: { dateTime: input.startDateTime, timeZone },
    end: { dateTime: input.endDateTime, timeZone },
    ...(input.attendeeEmail?.trim()
      ? { attendees: [{ email: input.attendeeEmail.trim() }] }
      : {}),
  };

  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );

  if (res.status === 401) {
    disconnectGoogleCalendar();
    throw new CalendarAuthError('Your Google Calendar session expired. Please sign in again.', 401);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(body.error?.message || `Failed to create calendar event (${res.status}).`);
  }
  return (await res.json()) as GoogleCalendarEvent;
}

export async function deleteGoogleCalendarEvent(eventId: string): Promise<void> {
  const token = getGoogleWorkspaceAccessToken();
  if (!token) {
    throw new CalendarAuthError('Google Calendar is not connected.', 401);
  }
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
      eventId
    )}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (res.status === 401) {
    disconnectGoogleCalendar();
    throw new CalendarAuthError('Your Google Calendar session expired. Please sign in again.', 401);
  }
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(body.error?.message || `Failed to delete event (${res.status}).`);
  }
}

export function formatCalendarEventTime(event: GoogleCalendarEvent): string {
  const startRaw = event.start.dateTime || event.start.date;
  if (!startRaw) return 'Scheduled';
  const isAllDay = Boolean(event.start.date && !event.start.dateTime);
  const startDate = new Date(startRaw);
  if (Number.isNaN(startDate.getTime())) return startRaw;
  if (isAllDay) {
    return startDate.toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  }
  return startDate.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
