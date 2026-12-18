# Outbound Dial Failure Analysis

## Summary

Single-call tests through the Studio Outbound Dial API fail after the public API forwards the request to Agora's internal SIP Manager service. Agent loading and local request validation succeed, and the Campaign API accepts the same agent and phone-number resources.

## Agent loading succeeds

The Payment Reminder Agent loads successfully:

```json
{
  "agent_id": "62a2fd24c4e646d9a487b2e52de918f6",
  "agent_type": "CALL_AGENT",
  "properties": {
    "has_asr": true,
    "asr_vendor": "deepgram",
    "has_llm": true,
    "llm_vendor": "custom",
    "has_tts": true,
    "tts_vendor": "minimax"
  }
}
```

This rules out an invalid agent ID or a failure to retrieve the agent configuration.

## The local call request is valid

The local route receives:

```text
Agent: 62a2fd24c4e646d9a487b2e52de918f6
Phone resource: 630
Destination: +19738187477
Call ID: 62849bc5-87b0-4290-85b5-4f09b838449b
```

The call ID is a valid UUID, the destination is in E.164 format, and the phone resource exists.

## Request sent to Agora

The logged Studio request contains:

```json
{
  "phone_num_id": 630,
  "call_id": "62849bc5-87b0-4290-85b5-4f09b838449b",
  "properties": {
    "has_properties": true,
    "has_asr": true,
    "asr_vendor": "deepgram",
    "has_llm": true,
    "llm_vendor": "custom",
    "has_tts": true,
    "tts_vendor": "minimax"
  },
  "enable_recording": true,
  "max_duration_seconds": 300,
  "max_silence_duration_ms": 60000,
  "max_ring_duration_ms": 30000,
  "idle_timeout": 120
}
```

`to_number` is sent but is not displayed by the current summary logger. The preceding `studio_outbound_dial_start` entry confirms its value.

## Public and downstream errors differ

The request to Agora receives HTTP `500`, but the response states that the internal SIP Manager request received `400 Bad Request`:

```text
Public Studio API:
500 Internal Server Error

Internal SIP Manager:
400 Bad Request
```

The observed flow is:

1. Agora accepts the authenticated request.
2. Agora translates it into an internal SIP Manager request.
3. SIP Manager rejects the translated request as invalid.
4. Studio API wraps the downstream `400` as a public `500`.

The older Outbound Debt Collector agent produced a downstream SIP Manager `500`. The SDR and Payment Reminder agents produced downstream SIP Manager `400` responses. There are therefore at least two downstream failure modes.

## Likely request issue

The current implementation sends the selected agent's stored configuration as inline `properties`:

```json
{
  "properties": {
    "...": "..."
  }
}
```

It does not send the selected stored agent as:

```json
{
  "external_agent_id": "62a2fd24c4e646d9a487b2e52de918f6"
}
```

The enhanced debug log would display `external_agent_id` if it were present.

For an existing stored agent, the documented preferred request uses `external_agent_id`. Replaying stored properties inline may be invalid when the properties contain credential resource references or configuration intended to be resolved as part of the stored agent pipeline. This is especially relevant to the Payment Reminder Agent because it uses BYOK Deepgram, a custom LLM, and Minimax resources.

Previous attempts using `external_agent_id` returned a downstream `500`, which suggests that Agora may have problems with both paths:

- Inline `properties`: SIP Manager rejects the translated request with `400`.
- `external_agent_id`: SIP Manager previously failed with `500`.

A controlled test using the enhanced logger and only `external_agent_id` would make this distinction conclusive.

## Campaign comparison

The Campaign API accepts the same resources:

```json
{
  "campaign_name": "Follow-up campaign",
  "phone_number_id": "630",
  "agent_id": "62a2fd24c4e646d9a487b2e52de918f6",
  "dial_tasks_count": 1,
  "enable_transcript": true,
  "enable_recording": true
}
```

Response:

```text
201 Created
campaign_id: 05b52d02-6cf5-4fce-8f3f-7bb7ec82fb12
status: scheduled
```

This proves that Campaign API validation accepts the agent, phone resource, and recipient. It does not by itself prove that the scheduled dial completed. Campaign status or call history must confirm execution.

## Agora request IDs

Use the Agora `request_id` values when escalating the issue, not the local camel-case `requestId` values.

```text
Outbound Debt Collector, downstream 500:
c16ace9debb44deda072cc3b86f2e13b

SDR Caller, downstream 400:
b8b74bf3c37c4b6788dbe26fc0eaeff0

Payment Reminder, downstream 400:
d7562109381d4d4ebe376517632c3b7c
3942bd174b844eb9af514e404b4a1209

Successful campaign creation:
69234fc1bd3747cb82c3b35a1fe35f72
```

## Product issue statement

The same agent and phone resource pass Campaign API validation, while Outbound Dial's internal SIP Manager translation returns `400`, which Studio API incorrectly exposes as `500`. The public response does not include the downstream validation body, so the caller cannot determine which translated field SIP Manager rejected.
