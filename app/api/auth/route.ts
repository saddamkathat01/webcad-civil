import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '../../../lib/prisma';

const AUTH_RATE_LIMIT = 12;
const AUTH_WINDOW_MS = 60_000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ipAttempts = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const firstIp = forwarded.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

function isAllowedByRateLimit(ip: string): boolean {
  const now = Date.now();
  const current = ipAttempts.get(ip);

  if (!current || now > current.resetAt) {
    ipAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return true;
  }

  if (current.count >= AUTH_RATE_LIMIT) {
    return false;
  }

  current.count += 1;
  return true;
}

export async function POST(req: Request) {
  try {
    const clientIp = getClientIp(req);
    if (!isAllowedByRateLimit(clientIp)) {
      return NextResponse.json(
        { error: 'Too many authentication attempts. Please wait a minute and try again.' },
        { status: 429 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const mode = body?.mode === 'register' ? 'register' : 'login';
    const rawEmail = body?.email;
    const rawPassword = body?.password;
    const rawName = body?.name;
    const rawRole = body?.role;

    if (typeof rawEmail !== 'string' || typeof rawPassword !== 'string') {
      return NextResponse.json({ error: 'Valid email and password are required' }, { status: 400 });
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (!normalizedEmail || normalizedEmail.length > 160 || !EMAIL_REGEX.test(normalizedEmail)) {
      return NextResponse.json({ error: 'Please enter a valid email address' }, { status: 400 });
    }

    if (rawPassword.length < 6 || rawPassword.length > 128) {
      return NextResponse.json(
        { error: 'Password must be between 6 and 128 characters' },
        { status: 400 }
      );
    }

    if (mode === 'register') {
      const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existing) {
        return NextResponse.json({ error: 'Account already exists with this email' }, { status: 409 });
      }

      const passwordHash = await bcrypt.hash(rawPassword, 10);
      const roleString = typeof rawRole === 'string' ? rawRole.toUpperCase() : 'ENGINEER';
      const validRole =
        roleString === 'ADMIN' || roleString === 'ENGINEER' || roleString === 'VIEWER'
          ? roleString
          : 'ENGINEER';

      const fallbackName = normalizedEmail.split('@')[0] || 'Engineer';
      const cleanName =
        typeof rawName === 'string' && rawName.trim().length > 0
          ? rawName.trim().slice(0, 80)
          : fallbackName.slice(0, 80);

      const user = await prisma.user.create({
        data: {
          name: cleanName,
          email: normalizedEmail,
          passwordHash,
          role: validRole,
        },
      });

      await prisma.auditLog.create({
        data: { userId: user.id, action: `Registered new ${user.role} account` },
      });

      return NextResponse.json(
        {
          user: { id: user.id, name: user.name, email: user.email, role: user.role.toLowerCase() },
        },
        { status: 201 }
      );
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const validPassword = await bcrypt.compare(rawPassword, user.passwordHash);
    if (!validPassword) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    await prisma.auditLog.create({
      data: { userId: user.id, action: 'Logged into SKCAD' },
    });

    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role.toLowerCase() },
    });
  } catch (err: unknown) {
    console.error('Auth API Error:', err);
    return NextResponse.json(
      { error: 'Unable to process authentication request right now.' },
      { status: 500 }
    );
  }
}