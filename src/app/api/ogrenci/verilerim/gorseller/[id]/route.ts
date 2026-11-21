import { istanbulDate } from "@/lib/analytics";
import { imageForOwnerExport, imageHeaders, requireImageViewer } from "@/server/images/access";
import { robotErrorResponse } from "@/server/robot/api";

/**
 * GET /api/ogrenci/verilerim/gorseller/[id] — download of one of the signed-in student's own
 * photos (listed in their data export), also from classes they have left. Nobody else's.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/ogrenci/verilerim/gorseller/[id]">) {
  try {
    const user = await requireImageViewer(request);
    const { id } = await params;
    const { image, data } = await imageForOwnerExport(user, id);
    const name = `fotograf-${istanbulDate(image.createdAt)}-${image.id.slice(0, 8)}.jpg`;
    return new Response(new Uint8Array(data), {
      headers: imageHeaders(image.contentType, data.byteLength, `attachment; filename="${name}"`),
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
