import * as Keychain from 'react-native-keychain';

const SERVICE = 'smart-attendance-device-id';
let cached: string | null = null;

function randomHex(bytes: number): string {
  let out = '';
  for (let i = 0; i < bytes; i++) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

/**
 * A stable random identifier for this installation, used ONLY for the audit trail. It is not a
 * security control: a person's attendance is bound to their face, not to a phone, so the same faculty
 * member can use any device.
 */
export async function getDeviceId(): Promise<string> {
  if (cached) {
    return cached;
  }
  try {
    const saved = await Keychain.getGenericPassword({ service: SERVICE });
    if (saved) {
      cached = saved.password;
      return cached;
    }
  } catch {
    // fall through and create a new one
  }
  const id = `dev-${randomHex(12)}`;
  try {
    await Keychain.setGenericPassword('device', id, { service: SERVICE });
  } catch {
    // keep going with an in-memory id
  }
  cached = id;
  return id;
}
