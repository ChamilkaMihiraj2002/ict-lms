import { NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import { writeAdminAuditEvent } from "@/server/audit/audit";
import {
  requireAdminActor,
  handleAdminRouteError,
  handleAdminDeleteRequest,
} from "@/server/admin/route-helpers";
import { validateRequest } from "@/server/validation/request";

import {
  createPaperSchema,
  updatePaperSchema,
} from "@/server/validation/schemas";

export async function GET() {
  try {
    await requireAdminActor();

    const papers = await prisma.paper.findMany({
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(papers);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Admin fetch papers error",
      "Failed to fetch papers",
    );
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(request, createPaperSchema);

    if (!validation.success) {
      return validation.response;
    }

    const { title, grade, medium, year, driveUrl, description } =
      validation.data;

    const paper = await prisma.paper.create({
      data: {
        title,
        grade,
        medium,
        year,
        driveUrl,
        description,
      },
    });

    await writeAdminAuditEvent(actor.id, "CREATE_PAPER", "PAPER", paper.id, {
      title: paper.title,
      grade: paper.grade,
      medium: paper.medium,
    });

    return NextResponse.json(paper);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Create paper API error",
      "Failed to create paper",
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(request, updatePaperSchema);

    if (!validation.success) {
      return validation.response;
    }

    const { id, title, grade, medium, year, driveUrl, description } =
      validation.data;

    const updated = await prisma.paper.update({
      where: { id },
      data: {
        title,
        grade,
        medium,
        year,
        driveUrl,
        description,
      },
    });

    await writeAdminAuditEvent(actor.id, "UPDATE_PAPER", "PAPER", updated.id, {
      grade: updated.grade,
      medium: updated.medium,
      title: updated.title,
    });

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Update paper API error",
      "Failed to update paper",
    );
  }
}

export async function DELETE(request: Request) {
  return handleAdminDeleteRequest(request, {
    missingIdMessage: "Paper ID is required",
    auditAction: "DELETE_PAPER",
    resourceType: "PAPER",
    deleteRecord: (id) => prisma.paper.delete({ where: { id } }),
    logMessage: "Delete paper error",
    responseMessage: "Failed to delete paper",
  });
}
