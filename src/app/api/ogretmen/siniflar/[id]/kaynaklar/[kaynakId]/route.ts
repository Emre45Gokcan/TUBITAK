import { robotErrorResponse, robotJson } from "@/server/robot/api";
import { readLimitedForm, requireApiTeacher, requireUuid, uploadedFile } from "@/server/resources/api";
import { replaceResource } from "@/server/resources/service";

export const maxDuration = 60;

/**
 * POST /api/ogretmen/siniflar/[id]/kaynaklar/[kaynakId] — replaces the file of one of the teacher's
 * resources (multipart/form-data `file`). Same id and assignment selections, new version and
 * chunks; the old chunks can't be retrieved any more and the old file is queued for deletion.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/ogretmen/siniflar/[id]/kaynaklar/[kaynakId]">) {
  try {
    const teacher = await requireApiTeacher(request);
    const { id, kaynakId } = await params;
    const form = await readLimitedForm(request);
    const resource = await replaceResource(teacher, requireUuid(id), requireUuid(kaynakId), uploadedFile(form));
    return robotJson({ success: true, resource });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
