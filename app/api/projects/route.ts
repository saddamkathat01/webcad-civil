import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';

// GET /api/projects?userId=... -> Fetch only authorized user's projects
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    if (!userId) {
      return NextResponse.json({ error: 'Missing userId parameter' }, { status: 400 });
    }

    const projects = await prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
    });

    return NextResponse.json({
      projects: projects.map((p: {
        id: string;
        ownerId: string;
        name: string;
        unit: string;
        layers: unknown;
        elements: unknown;
        dimStyle: unknown;
        updatedAt: Date;
      }) => ({
        projectId: p.id,
        ownerId: p.ownerId,
        projectName: p.name,
        unit: p.unit,
        layers: p.layers,
        elements: p.elements,
        dimStyle: p.dimStyle,
        updatedAt: p.updatedAt.getTime(),
      })),
    });
  } catch (err) {
    console.error('GET /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to load projects from PostgreSQL' }, { status: 500 });
  }
}

// POST /api/projects -> Create or Update drawing in PostgreSQL
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { projectId, ownerId, projectName, unit, layers, elements, dimStyle } = body;

    if (!ownerId || !projectName || !Array.isArray(elements)) {
      return NextResponse.json({ error: 'Invalid project payload' }, { status: 400 });
    }

    // Verify user exists & is not a read-only VIEWER
    const owner = await prisma.user.findUnique({ where: { id: ownerId } });
    if (!owner) {
      return NextResponse.json({ error: 'User not authenticated in database' }, { status: 401 });
    }
    if (owner.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewer role is read-only' }, { status: 403 });
    }

    // Check if updating an existing DB project owned by this user
    const existing = projectId ? await prisma.project.findUnique({ where: { id: projectId } }) : null;
    if (existing && existing.ownerId !== ownerId && owner.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Unauthorized project access' }, { status: 403 });
    }

    const saved = existing
      ? await prisma.project.update({
          where: { id: existing.id },
          data: {
            name: projectName,
            unit: unit || 'm',
            layers: layers || {},
            elements,
            dimStyle: dimStyle || {},
          },
        })
      : await prisma.project.create({
          data: {
            name: projectName,
            unit: unit || 'm',
            ownerId,
            layers: layers || {},
            elements,
            dimStyle: dimStyle || {},
          },
        });

    return NextResponse.json({
      project: {
        projectId: saved.id,
        ownerId: saved.ownerId,
        projectName: saved.name,
        unit: saved.unit,
        layers: saved.layers,
        elements: saved.elements,
        dimStyle: saved.dimStyle,
        updatedAt: saved.updatedAt.getTime(),
      },
    });
  } catch (err) {
    console.error('POST /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to sync project to database' }, { status: 500 });
  }
}

// DELETE /api/projects?projectId=...&userId=...
export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get('projectId');
    const userId = searchParams.get('userId');
    if (!projectId || !userId) {
      return NextResponse.json({ error: 'Missing projectId or userId' }, { status: 400 });
    }

    const existing = await prisma.project.findUnique({ where: { id: projectId } });
    if (!existing || existing.ownerId !== userId) {
      return NextResponse.json({ error: 'Not authorized to delete this project' }, { status: 403 });
    }

    await prisma.project.delete({ where: { id: projectId } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error('DELETE /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 });
  }
}