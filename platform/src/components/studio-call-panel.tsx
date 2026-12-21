"use client";

import { FormEvent, useEffect, useState } from "react";
import { Hand, Loader2, Megaphone, PhoneCall, PhoneOff, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatTimestamp,
  sessionIsFinal,
  SPEAK_MAX_BYTES,
  utf8ByteLength,
  v3Fetch,
  type SessionActionReceipt,
  type SessionAnalysis,
  type SessionDetail,
} from "@/components/v3-api";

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
  const [action, setAction] = useState<"speak" | "interrupt" | "stop" | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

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
  const running = detail?.status === "running";
  const stopping = detail?.status === "stopping";
  const canStop = Boolean(detail) && !final && !stopping;
  const speakBytes = utf8ByteLength(speakText);

  // Live session actions. A receipt confirms dispatch, not that the line was heard.
  async function runAction(
    name: "speak" | "interrupt" | "stop",
    body?: Record<string, unknown>,
  ) {
    setAction(name);
    setActionMessage(null);
    try {
      const response = await v3Fetch<SessionActionReceipt | SessionDetail>(
        `sessions/${encodeURIComponent(agentSessionId)}/${name}`,
        { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) },
      );
      if (name === "stop") {
        if (response && typeof response === "object" && "status" in response) {
          setDetail((current) => ({ ...(current ?? {}), ...(response as SessionDetail) }));
        }
        setActionMessage("Stopping call...");
      } else {
        setActionMessage(name === "speak" ? "Line sent to the agent." : "Agent interrupted.");
        if (name === "speak") setSpeakText("");
      }
    } catch (actionError) {
      setActionMessage(
        actionError instanceof Error ? actionError.message : `Could not ${name}.`,
      );
    } finally {
      setAction(null);
    }
  }

  function submitSpeak(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!speakText.trim() || speakBytes > SPEAK_MAX_BYTES) return;
    void runAction("speak", { text: speakText, if_busy: "queue" });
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
            {canStop && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={action !== null}
                onClick={() => void runAction("stop")}
              >
                {action === "stop" ? <Loader2 className="animate-spin" /> : <PhoneOff />} End call
              </Button>
            )}
            <Badge variant={final ? "muted" : "success"} className="capitalize">
              {detail?.status || "starting"}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <div className="text-muted-foreground grid gap-1 text-xs sm:grid-cols-2">
          <span>Session: <code className="text-foreground">{agentSessionId}</code></span>
          {detail?.start_ts != null && <span>Started: {formatTimestamp(detail.start_ts)}</span>}
          {detail?.stop_ts != null && <span>Stopped: {formatTimestamp(detail.stop_ts)}</span>}
          {detail?.failure && (
            <span className="sm:col-span-2">
              Failure ({detail.failure.code}
              {detail.failure.provider ? `, ${detail.failure.provider}` : ""}): {detail.failure.message}
            </span>
          )}
        </div>
        {error && <p className="text-amber-400 text-xs">{error} Retrying...</p>}
        {!detail && !error ? (
          <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
            <Loader2 className="size-4 animate-spin" /> Waiting for the session...
          </div>
        ) : (
          <div className="space-y-4">
            {running && (
              <form className="space-y-2" onSubmit={submitSpeak}>
                <p className="text-sm font-medium">Live controls</p>
                <div className="flex flex-wrap gap-2">
                  <Input
                    className="min-w-0 flex-1"
                    value={speakText}
                    onChange={(event) => setSpeakText(event.target.value)}
                    placeholder="Text for the agent to say"
                    aria-label="Text for the agent to say"
                    aria-invalid={speakBytes > SPEAK_MAX_BYTES}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={action !== null || !speakText.trim() || speakBytes > SPEAK_MAX_BYTES}
                  >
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
                <p className="text-muted-foreground text-xs">
                  {speakBytes}/{SPEAK_MAX_BYTES} bytes. Speak queues the line behind current speech
                  (cascaded agents only); Interrupt stops the current reply without ending the call.
                  {actionMessage ? ` ${actionMessage}` : ""}
                </p>
              </form>
            )}
            <div className="space-y-2">
            <p className="text-sm font-medium">Post-call analysis</p>
            <SessionAnalysisView analysis={detail?.analysis} final={final} />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
