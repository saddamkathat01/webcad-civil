import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '../../../lib/prisma';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { mode, name, email, password, role } = body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return NextResponse.json({ error: 'Valid email and password are required' }, { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (mode === 'register') {
      const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existing) {
        return NextResponse.json({ error: 'Account already exists with this email' }, { status: 409 });
      }
      if (password.length < 6) {
        return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const validRole = ['ADMIN', 'ENGINEER', 'VIEWER'].includes(String(role).toUpperCase())
        ? (String(role).toUpperCase() as 'ADMIN' | 'ENGINEER' | 'VIEWER')
        : 'ENGINEER';

      const user = await prisma.user.create({
        data: {
          name: (name || normalizedEmail.split('@')[0]).trim(),
          email: normalizedEmail,
          passwordHash,
          role: validRole,
        },
      });

      await prisma.auditLog.create({
        data: { userId: user.id, action: `Registered new ${user.role} account` },
      });

      return NextResponse.json({
        user: { id: user.id, name: user.name, email: user.email, role: user.role.toLowerCase() },
      });
    }

    // Default: Login mode
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const validPassword = await bcrypt.compare(password, user.passwordHash);
    if (!validPassword) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    await prisma.auditLog.create({
      data: { userId: user.id, action: 'Logged into WebCAD Studio' },
    });

    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role.toLowerCase() },
    });
  } catch (err) {
    console.error('Auth API Error:', err);
    const detail = err instanceof Error ? err.message : 'Unknown database error';
    return NextResponse.json(
      { error: `Database connection error: ${detail}` },
      { status: 500 }
    );
  }
}