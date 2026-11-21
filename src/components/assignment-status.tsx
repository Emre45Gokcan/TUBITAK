import { Badge } from "@/components/ui/badge";
import type { AssignmentStatus } from "@/lib/assignment";

export function AssignmentStatusBadge({ status }: { status: AssignmentStatus }) {
  if (status === "archived") return <Badge variant="secondary">Arşivlendi</Badge>;
  if (status === "published") return <Badge variant="outline">Yayımlandı</Badge>;
  return <Badge variant="secondary">Taslak</Badge>;
}
