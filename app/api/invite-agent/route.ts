import { NextRequest, NextResponse } from 'next/server';
import { ExpiresIn, V3ValidationError } from 'agora-agents';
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
    const agent = buildAgent(client);

    // Optional: run once in a separate server setup script and store saved.id.
    // const saved = await buildAgent(client).save({ name: 'Ada' });
    // To reuse it, import SavedAgent from 'agora-agents' and replace the agent line above:
    // const agent = await SavedAgent.get(client, savedId);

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

    // start() returns the session ID, which the stop route needs. The API answers
    // 201 with a lowercase GA status; session.status is 'starting' or 'running'.
    const sessionId = await session.start();

    return NextResponse.json({
      agent_id: sessionId,
      create_ts: Math.floor(Date.now() / 1000),
      state: session.status,
    } as AgentResponse);
  } catch (error) {
    // The SDK rejects invalid input locally, for example a channel name over 64 UTF-8 bytes.
    if (error instanceof V3ValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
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
