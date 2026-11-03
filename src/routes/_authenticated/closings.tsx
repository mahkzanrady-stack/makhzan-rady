import { createFileRoute } from "@tanstack/react-router";
import { AgentPickerPage } from "@/components/agent-picker-page";

export const Route = createFileRoute("/_authenticated/closings")({
  head: () => ({ meta: [{ title: "التقفيلات | dafter" }, { name: "description", content: "تقفيل حسابات المناديب." }] }),
  component: () => <AgentPickerPage mode="closings" />,
});
