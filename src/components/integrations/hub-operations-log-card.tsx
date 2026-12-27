import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { getIntegrationHubOperationsFn } from "@/lib/integrations/hub.functions";

type Operation = Awaited<ReturnType<typeof getIntegrationHubOperationsFn>>[number];
type DirectionFilter = "all" | "receive" | "send";

function outcomeVariant(
  outcome: Operation["outcome"],
): "default" | "secondary" | "destructive" | "outline" {
  if (outcome === "success") return "secondary";
  if (outcome === "failed") return "destructive";
  return "outline";
}

export function HubOperationsLogCard({ appSlug }: { appSlug: string }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Operation[] | null>(null);
  const [filter, setFilter] = useState<DirectionFilter>("all");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setEntries(null);
    setFilter("all");
  }, [appSlug]);

  useEffect(() => {
    if (open && entries === null) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appSlug]);

  async function load() {
    setLoading(true);
    try {
      const data = await getIntegrationHubOperationsFn({ data: { appSlug, limit: 50 } });
      setEntries(data);
    } catch {
      toast.error("تعذر تحميل سجل العمليات");
    } finally {
      setLoading(false);
    }
  }

  const visible = (entries ?? []).filter(
    (entry) => filter === "all" || entry.direction === filter,
  );

  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>سجل العمليات</CardTitle>
                <CardDescription>آخر عمليات الاستقبال والإرسال مع هذا التطبيق.</CardDescription>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={filter === "all" ? "default" : "outline"}
                onClick={() => setFilter("all")}
              >
                كل العمليات
              </Button>
              <Button
                type="button"
                size="sm"
                variant={filter === "receive" ? "default" : "outline"}
                onClick={() => setFilter("receive")}
              >
                استقبال
              </Button>
              <Button
                type="button"
                size="sm"
                variant={filter === "send" ? "default" : "outline"}
                onClick={() => setFilter("send")}
              >
                إرسال
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw className="h-3.5 w-3.5" /> تحديث
              </Button>
            </div>

            {loading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}

            {entries !== null && !loading && visible.length === 0 && (
              <p className="text-sm text-muted-foreground">لا توجد عمليات مسجلة بعد.</p>
            )}

            <div className="space-y-2">
              {visible.map((entry, index) => (
                <div
                  key={`${entry.direction}-${entry.eventType}-${entry.occurredAt ?? "na"}-${index}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3"
                >
                  <Badge variant="outline">
                    {entry.direction === "receive" ? "استقبال" : "إرسال"}
                  </Badge>
                  <code dir="ltr" className="font-mono text-xs">
                    {entry.eventType}
                  </code>
                  <span className="text-xs text-muted-foreground">
                    {entry.occurredAt
                      ? new Date(entry.occurredAt).toLocaleString("ar-EG")
                      : "—"}
                  </span>
                  <Badge variant={outcomeVariant(entry.outcome)}>{entry.label}</Badge>
                  {entry.detail && (
                    <span className="w-full text-xs text-destructive">{entry.detail}</span>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
