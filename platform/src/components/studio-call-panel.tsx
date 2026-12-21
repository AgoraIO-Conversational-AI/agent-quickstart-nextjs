"use client";

import { useEffect, useState } from "react";
import { Loader2, PhoneCall, Sparkles, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  failureText,
  formatTimestamp,
  sessionCanStop,
  sessionIsFinal,
  v3Fetch,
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
  const [ending, setEnding] = useState(false);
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

  // Stopping takes a moment: the API answers `stopping` and polling shows the end.
  async function endSession() {
    setEnding(true);
    setActionMessage(null);
    try {
      const stopped = await v3Fetch<SessionDetail | null>(
        `sessions/${encodeURIComponent(agentSessionId)}/stop`,
        { method: "POST" },
      );
      setDetail((current) =>
        current ? { ...current, status: stopped?.status ?? "stopping" } : current,
      );
      setActionMessage({ text: "Ending session..." });
    } catch (stopError) {
      setActionMessage({
        text: stopError instanceof Error ? stopError.message : "Could not end the session.",
        failed: true,
      });
    } finally {
      setEnding(false);
    }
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
            {sessionCanStop(detail?.status) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="End session"
                disabled={ending}
                onClick={() => void endSession()}
              >
                {ending ? <Loader2 className="animate-spin" /> : <X />} End session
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
