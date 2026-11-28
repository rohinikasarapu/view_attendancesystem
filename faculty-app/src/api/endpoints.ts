import { request } from './client';
import type { LivenessAction, TraceFrame } from '../ml/liveness';

export type FacultyInfo = { facultyId: string; facultyName: string; department: string };

export type AttendanceAction = 'checkin' | 'checkout';

export type AttendanceRecord = {
  facultyId: string;
  facultyName: string;
  department: string;
  classroomId: string;
  sessionId: string;
  attendanceDate: string;
  checkInTime: string;
  checkOutTime?: string | null;
  checkOutClassroomId?: string | null;
  workMinutes?: number | null;
  status: 'PRESENT';
};

export type Challenge = {
  challengeId: string;
  sequence: LivenessAction[];
  expiresAt: string;
  ttlSeconds: number;
};

export type LivenessPayload = {
  challengeId: string;
  frames: TraceFrame[];
  embeddings: number[][];
};

export type EnrollPoseBody = { pose: string; embedding: number[]; yaw: number; pitch: number };

export const api = {
  register: (body: {
    facultyId: string;
    facultyName: string;
    department: string;
    registrationCode?: string;
    consent: true;
    deviceId: string;
  }) =>
    request<{ facultyId: string; facultyName: string; department: string; enrollmentToken: string }>(
      '/api/faculty/register',
      { method: 'POST', body },
    ),

  enrollChallenge: (enrollmentToken: string, deviceId: string) =>
    request<Challenge>('/api/liveness/challenge', {
      method: 'POST',
      body: { purpose: 'enroll', enrollmentToken, deviceId },
    }),

  enroll: (body: { enrollmentToken: string; deviceId: string; poses: EnrollPoseBody[]; liveness: LivenessPayload }) =>
    request<{ message: string; registrationStatus: string }>('/api/face/enroll', { method: 'POST', body, timeoutMs: 30000 } as never),

  identify: (embedding: number[], deviceId: string) =>
    request<{ faculty: FacultyInfo; identityTicket: string; ticketTtlSeconds: number }>('/api/face/identify', {
      method: 'POST',
      body: { embedding, deviceId },
    }),

  attendanceChallenge: (identityTicket: string, deviceId: string) =>
    request<Challenge>('/api/liveness/challenge', {
      method: 'POST',
      body: { purpose: 'attendance', identityTicket, deviceId },
    }),

  verifyLiveness: (body: { identityTicket: string; deviceId: string } & LivenessPayload) =>
    request<{ livenessTicket: string; ticketTtlSeconds: number }>('/api/liveness/verify', { method: 'POST', body }),

  markAttendance: (body: { livenessTicket: string; qrToken: string; deviceId: string; action: AttendanceAction }) =>
    request<{ alreadyMarked: boolean; message: string; action: AttendanceAction; attendance: AttendanceRecord }>('/api/attendance/mark', {
      method: 'POST',
      body,
    }),

  deleteMyBiometrics: (identityTicket: string) =>
    request<{ message: string }>('/api/face/delete', { method: 'POST', body: { identityTicket } }),

  history: (facultyId: string, identityTicket: string) =>
    request<{ attendance: AttendanceRecord[] }>(`/api/attendance/history/${encodeURIComponent(facultyId)}`, {
      headers: { 'X-Identity-Ticket': identityTicket },
    }),
};
