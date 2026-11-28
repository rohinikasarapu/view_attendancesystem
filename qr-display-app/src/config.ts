/**
 * Backend base URL.
 *  - Android emulator reaching a backend on your computer: http://10.0.2.2:4000
 *  - Physical device on the same Wi-Fi: http://<your-computer-LAN-IP>:4000 (development only)
 *  - Production / pilot: your HTTPS URL, e.g. https://attendance.yourcollege.edu
 *
 * Release builds refuse plain-HTTP URLs (see api/client.ts), because session tokens and
 * administrator credentials must never travel unencrypted.
 */
export const API_BASE_URL: string = __DEV__ ? 'http://10.0.2.2:4000' : 'https://attendance.example.edu';

export const REQUEST_TIMEOUT_MS = 10000;
