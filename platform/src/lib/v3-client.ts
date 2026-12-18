import { NextResponse } from "next/server";
import {
  AgoraClient,
  Area,
  V3ConfigurationError,
  type V3Client,
} from "agora-agents";

import { getProjectAppId } from "@/lib/auth";
import { platformResources, v3ErrorResponse } from "@/lib/v3-contract.mjs";

function requiredEnv(name: string, value = process.env[name]): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new V3ConfigurationError(`Missing required environment variable: ${name}`);
  }
  return trimmed;
}

/**
 * Low-level v3 client for the selected project, using Basic auth.
 * The SDK reads AGORA_AGENTS_V3_BASE_URL (default https://preview.ai.agora.io);
 * a blank value counts as unset.
 */
export async function getV3Client(): Promise<V3Client> {
  const appId = requiredEnv(
    "AGORA_APP_ID",
    (await getProjectAppId()) || process.env.AGORA_APP_ID,
  );
  const client = new AgoraClient({
    area: Area.US,
    appId,
    customerId: requiredEnv("AGORA_CUSTOMER_ID"),
    customerSecret: requiredEnv("AGORA_CUSTOMER_SECRET"),
  });
  return platformResources(client);
}

/** Translate SDK and route errors into the shared JSON error shape. */
export function v3ErrorJson(error: unknown): NextResponse {
  const { status, body } = v3ErrorResponse(error);
  return NextResponse.json(body, { status });
}
