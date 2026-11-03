import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

export type ChatThread = {
  id: string;
  title: string;
  updated_at: string;
};

export function useChatThreads() {
  return useQuery({
    queryKey: ["chat_threads"],
    queryFn: async (): Promise<ChatThread[]> => {
      const { data, error } = await supabase
        .from("chat_threads")
        .select("id, title, updated_at")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export async function createThread(): Promise<string> {
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) throw new Error("غير مسجل الدخول");
  const { data, error } = await supabase
    .from("chat_threads")
    .insert({ user_id: userId })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export function ChatThreadList({
  activeId,
  onNavigate,
}: {
  activeId?: string;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: threads = [], isLoading } = useChatThreads();

  const newThread = useMutation({
    mutationFn: createThread,
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: ["chat_threads"] });
      onNavigate?.();
      navigate({ to: "/chat/$threadId", params: { threadId: id } });
    },
    onError: (e: Error) => toast.error(`تعذّر إنشاء محادثة: ${e.message}`),
  });

  const removeThread = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("chat_threads").delete().eq("id", id);
      if (error) throw error;
      return id;
    },
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: ["chat_threads"] });
      if (id === activeId) navigate({ to: "/chat" });
    },
    onError: (e: Error) => toast.error(`تعذّر الحذف: ${e.message}`),
  });

  return (
    <div className="flex h-full flex-col">
      <div className="p-2">
        <button
          onClick={() => newThread.mutate()}
          disabled={newThread.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          <Plus className="h-4 w-4" />
          محادثة جديدة
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2 pt-0">
        {isLoading && <p className="px-2 py-3 text-xs text-muted-foreground">جارٍ التحميل…</p>}
        {!isLoading && threads.length === 0 && (
          <p className="px-2 py-3 text-xs text-muted-foreground">لا توجد محادثات بعد</p>
        )}
        {threads.map((t) => (
          <div
            key={t.id}
            className={`group flex items-center gap-1 rounded-lg pl-1 text-sm transition-colors ${
              t.id === activeId ? "bg-primary text-primary-foreground" : "hover:bg-accent"
            }`}
          >
            <Link
              to="/chat/$threadId"
              params={{ threadId: t.id }}
              onClick={onNavigate}
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2"
            >
              <MessageSquare className="h-4 w-4 shrink-0" />
              <span className="min-w-0 truncate">{t.title}</span>
            </Link>
            <button
              aria-label="حذف المحادثة"
              onClick={() => removeThread.mutate(t.id)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md opacity-60 hover:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
