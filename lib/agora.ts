export const DEFAULT_AGENT_UID = 123456;

// RTC limits: channel names are counted in UTF-8 bytes, integer UIDs are signed 32-bit.
export const MAX_CHANNEL_BYTES = 64;
export const MAX_RTC_UID = 2147483647;

export function isChannelTooLong(channel: string): boolean {
  return new TextEncoder().encode(channel).length > MAX_CHANNEL_BYTES;
}

/** True for a number, or a string of digits, above the largest RTC UID. */
export function isUidTooLarge(uid: string | number): boolean {
  return /^\d+$/.test(String(uid)) && Number(uid) > MAX_RTC_UID;
}
