"use client";

import { type FormEvent, useEffect, useState } from "react";
import { Hand, Loader2, Megaphone, PhoneCall, Sparkles, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  canSpeak,
  failureText,
  formatTimestamp,
  sessionCanStop,
  sessionIsFinal,
  SPEAK_MAX_BYTES,
  utf8ByteLength,
  v3Fetch,
  type SessionAnalysis,
  type SessionDetail,
} from "@/components/v3-api";

type SessionAction = "speak" | "interrupt" | "stop";

const ACTION_DONE: Record<SessionAction, string> = {
  speak: "Line sent to the agent.",
  interrupt: "Agent interrupted.",
  stop: "Ending session...",
};
const ACTION_FAILED: Record<SessionAction, string> = {
  speak: "Could not send the line.",
  interrupt: "Could not interrupt the agent.",
  stop: "Could not end the session.",
};

export function SessionAnalysisView({
  analysis,
  final,
}: {
  analysis?: SessionAnalysis | null;
  final: boolean;
}) {
  if (!analysis) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <Sparkles className="size-4" />
        {final
          ? "No analysis was returned for this session."
          : "Analysis appears after the call ends, for variables marked extract."}
      </p>
    );
  }
  if (analysis.status !== "completed") {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        {analysis.status === "pending" && <Loader2 className="size-4 animate-spin" />}
        Analysis {analysis.status || "pending"}
        {analysis.skip_reason ? ` (${analysis.skip_reason.replaceAll("_", " ")})` : ""}
        {analysis.error ? `: ${analysis.error}` : "."}
      </p>
    );
  }
  const entries = Object.entries(analysis.result || {});
  if (entries.length === 0) {
    return <p className="text-muted-foreground text-sm">Analysis completed with no extracted values.</p>;
  }
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key} className="rounded-lg border border-border bg-muted/20 px-3 py-2">
          <dt className="text-muted-foreground font-mono text-[11px]">{key}</dt>
          <dd className="mt-1 text-sm leading-relaxed">
            {typeof value === "string" ? value : JSON.stringify(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function StudioCallPanel({
  agentSessionId,
  calleeE164,
  onCompleteChange,
}: {
  agentSessionId: string;
  calleeE164: string;
  onCompleteChange?: (complete: boolean) => void;
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speakText, setSpeakText] = useState("");
  const [action, setAction] = useState<SessionAction | null>(null);
  const [stopRequested, setStopRequested] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ text: string; failed?: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let analysisPolls = 0;

    async function poll() {
      try {
        const next = await v3Fetch<SessionDetail>(
          `sessions/${encodeURIComponent(agentSessionId)}`,
        );
        if (cancelled) return;
        setDetail(next);
        setError(null);
        const final = sessionIsFinal(next.status);
        onCompleteChange?.(final);
        // Analysis is optional. Give explicitly pending extraction one minute.
        if (!final || (next.analysis?.status === "pending" && analysisPolls++ < 15)) {
          timer = window.setTimeout(poll, final ? 4000 : 2000);
        }
      } catch (pollError) {
        if (cancelled) return;
        setError(
          pollError instanceof Error ? pollError.message : "Could not load session status.",
        );
        timer = window.setTimeout(poll, 4000);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [agentSessionId, onCompleteChange]);

  const final = sessionIsFinal(detail?.status);

  const live = detail?.status?.toLowerCase() === "running" && !stopRequested;
  const speakBytes = utf8ByteLength(speakText);

  async function runAction(name: SessionAction, body?: Record<string, unknown>) {
    setAction(name);
    setActionMessage(null);
    try {
      await v3Fetch(`sessions/${encodeURIComponent(agentSessionId)}/${name}`, {
        method: "POST",
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      // Ending takes a moment; polling shows when the session has stopped.
      if (name === "stop") setStopRequested(true);
      if (name === "speak") setSpeakText("");
      setActionMessage({ text: ACTION_DONE[name] });
    } catch (actionError) {
      setActionMessage({
        text: actionError instanceof Error ? actionError.message : ACTION_FAILED[name],
        failed: true,
      });
    } finally {
      setAction(null);
    }
  }

  function submitSpeak(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSpeak(speakText)) void runAction("speak", { text: speakText, if_busy: "queue" });
  }

  return (
    <Card className="overflow-hidden border-border/80 shadow-lg">
      <CardHeader className="border-border/80 border-b bg-card/80">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <PhoneCall className="size-4 text-accent" /> Agent session
            </CardTitle>
            <CardDescription>
              {detail?.agent_name || "Saved agent"} to {calleeE164}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {sessionCanStop(detail?.status) && !stopRequested && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="End session"
                disabled={action !== null}
                onClick={() => void runAction("stop")}
              >
                {action === "stop" ? <Loader2 className="animate-spin" /> : <X />} End session
              </Button>
            )}
            <Badge variant={final ? "muted" : "success"} className="capitalize">
              {(detail?.status || "starting").toLowerCase()}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <div className="text-muted-foreground grid gap-1 text-xs sm:grid-cols-2">
          <span>Session: <code className="text-foreground">{agentSessionId}</code></span>
          {detail?.start_ts != null && <span>Started: {formatTimestamp(detail.start_ts)}</span>}
          {detail?.stop_ts != null && <span>Stopped: {formatTimestamp(detail.stop_ts)}</span>}
          {detail?.failure && <span className="sm:col-span-2">Failure: {failureText(detail.failure)}</span>}
        </div>
        {live && (
          <form className="space-y-2" onSubmit={submitSpeak}>
            <p className="text-sm font-medium">Live controls</p>
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-0 flex-1"
                value={speakText}
                onChange={(event) => setSpeakText(event.target.value)}
                placeholder="Text for the agent to say"
                aria-label="Text for the agent to say"
                aria-describedby="speak-help"
                aria-invalid={speakBytes > SPEAK_MAX_BYTES}
              />
              <Button type="submit" size="sm" disabled={action !== null || !canSpeak(speakText)}>
                {action === "speak" ? <Loader2 className="animate-spin" /> : <Megaphone />} Speak
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={action !== null}
                onClick={() => void runAction("interrupt")}
              >
                {action === "interrupt" ? <Loader2 className="animate-spin" /> : <Hand />} Interrupt
              </Button>
            </div>
            <p id="speak-help" className="text-muted-foreground text-xs">
              {speakBytes}/{SPEAK_MAX_BYTES} bytes. Speak works for cascaded agents only and waits
              for the current reply to finish. Interrupt stops the current reply without ending the
              session.
            </p>
          </form>
        )}
        {/* Outside the live controls, so a result stays visible after they close. */}
        {actionMessage && (actionMessage.failed || !final) && (
          <p
            role={actionMessage.failed ? "alert" : "status"}
            className={actionMessage.failed ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
          >
            {actionMessage.text}
          </p>
        )}
        {error && <p className="text-amber-400 text-xs">{error} Retrying...</p>}
        {!detail && !error ? (
          <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
            <Loader2 className="size-4 animate-spin" /> Waiting for the session...
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm font-medium">Post-call analysis</p>
            <SessionAnalysisView analysis={detail?.analysis} final={final} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
