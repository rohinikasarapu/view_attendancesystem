import { request } from './client';

export type Admin = { id: string; username: string; role: 'admin' | 'superadmin' };

export type Classroom = { classroomId: string; name: string; department: string };

export type SessionType = 'checkin' | 'checkout';

export type SessionView = {
  sessionId: string;
  department: string;
  classroomId: string;
  plannedStart: string;
  startedAt: string | null;
  endedAt: string | null;
  expiresAt: string;
  sessionStatus: 'scheduled' | 'active' | 'ended';
  sessionType: SessionType;
};

export type QrCurrent = {
  token: string;
  validFrom: string;
  expiresAt: string;
  ttlSeconds: number;
  msRemaining: number;
  serverTime: string;
  session: { sessionId: string; department: string; classroomId: string; sessionStatus: string; sessionType: SessionType; expiresAt: string };
};

export type PendingFaculty = {
  facultyId: string;
  facultyName: string;
  department: string;
  enrolledAt?: string;
};

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; admin: Admin }>('/api/admin/login', { method: 'POST', body: { username, password } }),

  classrooms: (token: string) =>
    request<{ departments: string[]; classrooms: Classroom[] }>('/api/admin/classrooms', { token }),

  addClassroom: (token: string, body: Classroom) =>
    request<{ classroom: Classroom }>('/api/admin/classrooms', { method: 'POST', token, body }),

  createSession: (
    token: string,
    body: { department: string; classroomId: string; startTime: string; endTime: string; sessionType: SessionType },
  ) => request<{ session: SessionView }>('/api/sessions/create', { method: 'POST', token, body }),

  startSession: (token: string, sessionId: string) =>
    request<{ session: SessionView }>('/api/sessions/start', { method: 'POST', token, body: { sessionId } }),

  endSession: (token: string, sessionId: string) =>
    request<{ session: SessionView }>('/api/sessions/end', { method: 'POST', token, body: { sessionId } }),

  currentQr: (token: string, sessionId: string) =>
    request<QrCurrent>('/api/qr/current', { token, query: { sessionId }, timeoutMs: 4000 }),

  pending: (token: string) =>
    request<{ faculty: PendingFaculty[] }>('/api/admin/faculty/pending', { token }),

  approve: (token: string, facultyId: string) =>
    request<unknown>(`/api/admin/faculty/${encodeURIComponent(facultyId)}/approve`, { method: 'PATCH', token }),

  reject: (token: string, facultyId: string, reason: string) =>
    request<unknown>(`/api/admin/faculty/${encodeURIComponent(facultyId)}/reject`, {
      method: 'PATCH',
      token,
      body: { reason },
    }),

  addAuthorizedFaculty: (token: string, body: { facultyId: string; facultyName: string; department: string }) =>
    request<{ facultyId: string; registrationCode: string }>('/api/admin/authorized-faculty', {
      method: 'POST',
      token,
      body,
    }),

  resetRegistrationCode: (token: string, facultyId: string) =>
    request<{ facultyId: string; registrationCode: string }>(
      `/api/admin/authorized-faculty/${encodeURIComponent(facultyId)}/code`,
      { method: 'POST', token },
    ),
};
