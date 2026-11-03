import { createFileRoute, redirect } from "@tanstack/react-router";

// صفحة المستفيدين أُلغيت كواجهة مستقلة — الموردون لهم صفحة خاصة، وباقي الأطراف تُختار داخل النماذج
export const Route = createFileRoute("/_authenticated/beneficiaries")({
  beforeLoad: () => { throw redirect({ to: "/suppliers" }); },
});
