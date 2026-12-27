import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { getIntegrationHubOperationsFn } from "@/lib/integrations/hub.functions";
import { getIntegrationAppConfig } from "@/lib/integrations/app-registry";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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
  const app = getIntegrationAppConfig(appSlug);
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

  if (!app) return null;

  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className={open ? "cursor-pointer border-b px-4 py-3" : "cursor-pointer px-4 py-3"}>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base font-semibold text-secondary">سجل العمليات — {app.name.split(" ")[0]}</CardTitle>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-3 px-4 pb-4 pt-3">
            <p className="text-sm leading-relaxed text-muted-foreground">
              كل عملية استقبال واردة من {app.name.split(" ")[0]} أو إرسال صادر إليه، مع وقتها وحالتها.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={filter}
                onValueChange={(value) => setFilter(value as DirectionFilter)}
              >
                <SelectTrigger className="h-9 min-w-40 flex-1 rounded-md px-3 text-sm text-secondary sm:flex-none">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">كل العمليات</SelectItem>
                  <SelectItem value="receive">استقبال</SelectItem>
                  <SelectItem value="send">إرسال</SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 rounded-md px-3 text-sm"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw className="h-3.5 w-3.5" /> تحديث
              </Button>
            </div>

            {loading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}

            {entries !== null && !loading && visible.length === 0 && (
              <div className="rounded-lg border border-dashed border-border p-4 text-center text-sm leading-relaxed text-muted-foreground">
                لا توجد عمليات مسجلة بعد. ستظهر هنا عمليات الاستقبال والإرسال الخاصة بـ{app.name.split(" ")[0]}.
              </div>
            )}

            <div className="space-y-2">
              {visible.map((entry, index) => (
                <div
                  key={`${entry.direction}-${entry.eventType}-${entry.occurredAt ?? "na"}-${index}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-sm"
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
