import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';

const PROJECTS_RATE_LIMIT = 35;
const PROJECTS_WINDOW_MS = 60_000;
const MAX_PAYLOAD_BYTES = 4_000_000; // 4 MB cap
const MAX_ELEMENTS_COUNT = 10_000;
const MAX_PROJECTS_PER_USER = 50;
const ALLOWED_UNITS = new Set(['m', 'mm', 'cm', 'ft', 'in']);

const ipHits = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const firstIp = forwarded.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = ipHits.get(ip);

  if (!record || now > record.resetAt) {
    ipHits.set(ip, { count: 1, resetAt: now + PROJECTS_WINDOW_MS });
    return true;
  }

  if (record.count >= PROJECTS_RATE_LIMIT) {
    return false;
  }

  record.count += 1;
  return true;
}

// GET /api/projects?userId=... -> Fetch only authorized user's projects
export async function GET(req: Request) {
  try {
    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
      return NextResponse.json(
        { error: 'Too many requests. Please slow down.' },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId')?.trim();
    if (!userId || userId.length > 100) {
      return NextResponse.json({ error: 'Missing or invalid userId parameter' }, { status: 400 });
    }

    const projects = await prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
      take: MAX_PROJECTS_PER_USER,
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
  } catch (err: unknown) {
    console.error('GET /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to load projects' }, { status: 500 });
  }
}

// POST /api/projects -> Create or Update drawing in PostgreSQL
export async function POST(req: Request) {
  try {
    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
      return NextResponse.json(
        { error: 'Too many save requests. Please wait a moment.' },
        { status: 429 }
      );
    }

    const contentLength = Number(req.headers.get('content-length') || 0);
    if (contentLength > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Drawing payload exceeds 4MB limit' },
        { status: 413 }
      );
    }

    const rawText = await req.text();
    if (rawText.length > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Drawing payload exceeds 4MB limit' },
        { status: 413 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : undefined;
    const ownerId = typeof body?.ownerId === 'string' ? body.ownerId.trim() : '';
    const rawProjectName = typeof body?.projectName === 'string' ? body.projectName.trim() : '';
    const rawUnit = typeof body?.unit === 'string' ? body.unit.trim().toLowerCase() : 'm';
    const elements = body?.elements;
    const layers = body?.layers && typeof body.layers === 'object' ? body.layers : {};
    const dimStyle = body?.dimStyle && typeof body.dimStyle === 'object' ? body.dimStyle : {};

    if (!ownerId || ownerId.length > 100 || !rawProjectName || !Array.isArray(elements)) {
      return NextResponse.json({ error: 'Invalid project payload' }, { status: 400 });
    }

    if (elements.length > MAX_ELEMENTS_COUNT) {
      return NextResponse.json(
        { error: `Drawing exceeds maximum ${MAX_ELEMENTS_COUNT} elements limit` },
        { status: 413 }
      );
    }

    const cleanProjectName = rawProjectName.slice(0, 120);
    const cleanUnit = ALLOWED_UNITS.has(rawUnit) ? rawUnit : 'm';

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

    if (!existing) {
      const userProjectCount = await prisma.project.count({ where: { ownerId } });
      if (userProjectCount >= MAX_PROJECTS_PER_USER) {
        return NextResponse.json(
          { error: `Maximum ${MAX_PROJECTS_PER_USER} projects allowed per account in beta` },
          { status: 403 }
        );
      }
    }

    const saved = existing
      ? await prisma.project.update({
          where: { id: existing.id },
          data: {
            name: cleanProjectName,
            unit: cleanUnit,
            layers: layers as object,
            elements,
            dimStyle: dimStyle as object,
          },
        })
      : await prisma.project.create({
          data: {
            name: cleanProjectName,
            unit: cleanUnit,
            ownerId,
            layers: layers as object,
            elements,
            dimStyle: dimStyle as object,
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
  } catch (err: unknown) {
    console.error('POST /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to sync project to database' }, { status: 500 });
  }
}

// DELETE /api/projects?projectId=...&userId=...
export async function DELETE(req: Request) {
  try {
    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
      return NextResponse.json(
        { error: 'Too many requests. Please slow down.' },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get('projectId')?.trim();
    const userId = searchParams.get('userId')?.trim();
    if (!projectId || !userId || projectId.length > 100 || userId.length > 100) {
      return NextResponse.json({ error: 'Missing or invalid projectId or userId' }, { status: 400 });
    }

    const existing = await prisma.project.findUnique({ where: { id: projectId } });
    if (!existing || existing.ownerId !== userId) {
      return NextResponse.json({ error: 'Not authorized to delete this project' }, { status: 403 });
    }

    await prisma.project.delete({ where: { id: projectId } });
    return NextResponse.json({ deleted: true });
  } catch (err: unknown) {
    console.error('DELETE /api/projects error:', err);
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 });
  }
}