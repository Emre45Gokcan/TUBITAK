import { imageForViewer, imageHeaders, requireImageViewer } from "@/server/images/access";
import { robotErrorResponse } from "@/server/robot/api";

/**
 * GET /api/companion/images/[id] — a photo sent with a web robot message, for the student who
 * sent it (while enrolled) or, where transcripts are allowed, the class's teacher (audited).
 * There is no public URL: the bytes come from private storage through this route only.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/companion/images/[id]">) {
  try {
    const user = await requireImageViewer(request);
    const { id } = await params;
    const { image, data } = await imageForViewer(user, id);
    return new Response(new Uint8Array(data), {
      headers: imageHeaders(image.contentType, data.byteLength, 'inline; filename="fotograf.jpg"'),
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
