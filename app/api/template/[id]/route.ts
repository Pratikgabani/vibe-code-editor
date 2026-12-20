import {
  isAccessControlError,
  requireAuthenticatedUser,
  requireOwnedPlayground,
} from "@/lib/playground-access";
import { getTemplateFiles, SUPPORTED_TEMPLATES } from "@/lib/templates";
import type { TemplateId } from "@/lib/templates";
import { NextRequest } from "next/server";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuthenticatedUser();
    const param = await params;
    const playground = await requireOwnedPlayground(param.id, user.id);

    const templateKey = playground.template as TemplateId;

    if (!SUPPORTED_TEMPLATES.includes(templateKey)) {
      return Response.json({ error: "Invalid template" }, { status: 404 });
    }

    const templateFiles = getTemplateFiles(templateKey);

    return Response.json({ success: true, templateJson: templateFiles }, { status: 200 });
  } catch (error) {
    if (isAccessControlError(error)) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("Error generating template JSON:", error);
    return Response.json({ error: "Failed to generate template" }, { status: 500 });
  }
}
