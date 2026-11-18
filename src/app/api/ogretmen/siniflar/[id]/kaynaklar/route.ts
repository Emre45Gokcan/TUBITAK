import { robotErrorResponse, robotJson } from "@/server/robot/api";
import { readLimitedForm, requireApiTeacher, requireUuid, uploadTitle, uploadedFile } from "@/server/resources/api";
import { createResource } from "@/server/resources/service";

// A 5 MB PDF of up to 300 pages is read and indexed before the response.
export const maxDuration = 60;

/**
 * POST /api/ogretmen/siniflar/[id]/kaynaklar — a new learning resource in one of the signed-in
 * teacher's own classes. multipart/form-data: `file` (text-based PDF ≤ 5 MB, .txt or .md ≤ 1 MB)
 * and optional `title`. The class comes from the URL and is checked against the session; the file
 * is judged by its bytes, read, chunked and indexed before it is stored privately.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/ogretmen/siniflar/[id]/kaynaklar">) {
  try {
    const teacher = await requireApiTeacher(request);
    const id = requireUuid((await params).id);
    const form = await readLimitedForm(request);
    const resource = await createResource(teacher, id, { title: uploadTitle(form), file: uploadedFile(form) });
    return robotJson({ success: true, resource }, 201);
  } catch (error) {
    return robotErrorResponse(error);
  }
}
