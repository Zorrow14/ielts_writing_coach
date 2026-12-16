/**
 * POST /api/prompts/extract: reads an uploaded Task 1 image into a draft spec
 * for the learner to check (plan Phase 6). Multipart, one field: `image`.
 *
 * The image is never stored. It is read into memory, its type is checked from
 * its bytes, it is sent to Gemini inline with `store: false`, and it is
 * dropped when the request ends. It is not logged, and nothing about it but
 * its size and type reaches the request log. Nothing is written to the
 * database here: the draft goes back to the browser, and only the spec the
 * learner confirms is saved, by POST /api/prompts/upload.
 *
 * Spends one "extract" allowance (the daily, burst and global request caps;
 * lib/rate-limit.ts), claimed after the upload is checked and before Gemini.
 *
 * Upload pattern from the speaking app's app/api/evaluate/route.ts.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { RequestLog, errorResponse } from "@/lib/log";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure } from "@/lib/route-helpers";
import { extractVisual, UnsupportedImageError } from "@/lib/task1/extract";
import { sniffImage, UPLOAD_MAX_BYTES } from "@/lib/task1/upload";

export const maxDuration = 60;

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts/extract", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    // A declared size over the limit is refused before the body is read.
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > UPLOAD_MAX_BYTES + 64 * 1024) {
      return errorResponse(log, 413, "That image is too large. Use one under 4 MB.", {
        errorKind: "validation",
        detail: "declared size over limit",
      });
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorResponse(log, 400, "Expected the image as form data.", {
        errorKind: "validation",
        detail: "formData parse failed",
      });
    }

    const file = form.get("image");
    if (!(file instanceof File) || file.size === 0) {
      return errorResponse(log, 400, "No image was attached.", { errorKind: "validation", detail: "missing image" });
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      return errorResponse(log, 413, "That image is too large. Use one under 4 MB.", {
        errorKind: "validation",
        detail: "image over size limit",
      });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = sniffImage(bytes);
    if (!mimeType) {
      return errorResponse(log, 415, "Upload a PNG, JPEG or WebP image.", {
        errorKind: "validation",
        detail: "unsupported image type",
      });
    }

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "extract", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const { draft } = await extractVisual({ data: bytes, mimeType });
    log.note("image_extracted", { bytes: bytes.length, mimeType, visuals: draft.specs.length, kind: draft.specs[0]?.kind });

    return log.finish(Response.json({ draft, usage: clientUsage(allowance) }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    if (error instanceof UnsupportedImageError) {
      return errorResponse(
        log,
        422,
        error.reason === "map"
          ? "That looks like a map. Maps cannot be uploaded yet: try a chart, a table or a process diagram, or make a map question on the Generate tab."
          : "We could not find a chart, table or process diagram in that image. Try a clearer, straight-on photo of the visual.",
        { errorKind: `unsupported_${error.reason}` },
      );
    }
    const gemini = geminiFailure(log, error, "read your image");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not read your image. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
