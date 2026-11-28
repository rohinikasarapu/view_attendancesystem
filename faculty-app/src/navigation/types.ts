import type { AttendanceRecord, FacultyInfo } from '../api/endpoints';

export type RootStackParamList = {
  Welcome: undefined;
  Register: undefined;
  Enroll: { enrollmentToken: string; facultyId: string; facultyName: string; department: string };
  RegistrationDone: { facultyName: string };
  Identify: { purpose: 'attendance' | 'checkout' | 'delete' };
  Liveness: undefined;
  ScanQr: undefined;
  Success: { attendance: AttendanceRecord; alreadyMarked: boolean; action: 'checkin' | 'checkout' };
  DataDeleted: undefined;
  Diagnostics: undefined;
};

export type Identity = { faculty: FacultyInfo; identityTicket: string };
