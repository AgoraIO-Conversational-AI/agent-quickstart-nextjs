import { NextRequest, NextResponse } from 'next/server';
import { generateClientToken } from 'agora-agents';
import {
  isChannelTooLong,
  isUidTooLarge,
  MAX_CHANNEL_BYTES,
  MAX_RTC_UID,
} from '@/lib/agora';

const EXPIRATION_TIME_IN_SECONDS = 3600;

function generateChannelName(): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 8);
  return `ai-conversation-${timestamp}-${random}`;
}

export async function GET(request: NextRequest) {
  // console.log('Generating Agora token...');
  const APP_ID = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const APP_CERTIFICATE = process.env.NEXT_AGORA_APP_CERTIFICATE;

  if (!APP_ID || !APP_CERTIFICATE) {
    return NextResponse.json(
      { error: 'Agora credentials are not set' },
      { status: 500 },
    );
  }

  const { searchParams } = new URL(request.url);
  const uidStr = searchParams.get('uid');
  const parsedUid = uidStr ? parseInt(uidStr, 10) : Number.NaN;
  const uid = Number.isNaN(parsedUid) || parsedUid <= 0
    ? Math.floor(Math.random() * 9_999_000) + 1000
    : parsedUid;
  const channelName = searchParams.get('channel') || generateChannelName();

  if (isChannelTooLong(channelName)) {
    return NextResponse.json(
      { error: `channel must not exceed ${MAX_CHANNEL_BYTES} bytes` },
      { status: 400 },
    );
  }
  if (isUidTooLarge(uid)) {
    return NextResponse.json(
      { error: `uid must not exceed ${MAX_RTC_UID}` },
      { status: 400 },
    );
  }

  try {
    // RTC + RTM only: the browser joins the channel and reads agent events over RTM,
    // but this token cannot call the Conversational AI REST API.
    const token = generateClientToken({
      appId: APP_ID,
      appCertificate: APP_CERTIFICATE,
      channelName,
      uid,
      tokenExpire: EXPIRATION_TIME_IN_SECONDS,
    });

    return NextResponse.json({
      token,
      uid: uid.toString(),
      channel: channelName,
    });
  } catch (error) {
    console.error('Error generating Agora token:', error);
    return NextResponse.json(
      {
        error: 'Failed to generate Agora token',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
