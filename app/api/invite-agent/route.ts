import { NextRequest, NextResponse } from 'next/server';
import { ExpiresIn, SavedAgent } from 'agora-agents';
import { ClientStartRequest, AgentResponse } from '@/types/conversation';
import { DEFAULT_AGENT_UID } from '@/lib/agora';
import { buildAgent, createClient } from '@/lib/rtc-agent';

export async function POST(request: NextRequest) {
  try {
    const { requester_id, channel_name }: ClientStartRequest = await request.json();
    if (!channel_name || !requester_id) {
      return NextResponse.json(
        { error: 'channel_name and requester_id are required' },
        { status: 400 },
      );
    }

    const client = createClient();
    const savedId = process.env.AGORA_SAVED_AGENT_ID?.trim();
    const agent = savedId ? await SavedAgent.get(client, savedId) : buildAgent(client);
    const session = agent.createSession({
      channel: channel_name,
      agentUid: String(DEFAULT_AGENT_UID),
      remoteUids: [requester_id],
      idleTimeout: 30,
      maxDuration: 3600, // hard stop after one hour (seconds)
      audioScenario: 'chorus', // web client → ultra-low-latency chorus profile
      expiresIn: ExpiresIn.hours(1),
      debug: false, // enable debug to show restful API calls in the console
    });

    // start() returns the session ID, which the stop route needs.
    const sessionId = await session.start();

    return NextResponse.json({
      agent_id: sessionId,
      create_ts: Math.floor(Date.now() / 1000),
      state: 'RUNNING',
    } as AgentResponse);
  } catch (error) {
    console.error('Error starting conversation:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to start conversation',
      },
      { status: 500 },
    );
  }
}
