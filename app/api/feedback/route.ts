import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

type FeedbackDelegate = {
  create: (args: {
    data: {
      type: string;
      title: string;
      description: string;
      pageUrl: string | null;
      userEmail: string | null;
    };
  }) => Promise<{ id: string }>;
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const type = ['bug', 'feature', 'ux'].includes(body?.type) ? body.type : 'bug';
    const title = String(body?.title || '').trim();
    const description = String(body?.description || '').trim();
    const pageUrl = String(body?.pageUrl || '').trim().slice(0, 300);
    const userEmail = String(body?.userEmail || '').trim().slice(0, 160);

    if (title.length < 3 || description.length < 5) {
      return NextResponse.json(
        { error: 'Please provide a short title and clear description.' },
        { status: 400 }
      );
    }

    if (title.length > 160 || description.length > 3000) {
      return NextResponse.json(
        { error: 'Input length exceeds allowed limit.' },
        { status: 400 }
      );
    }

    const prismaRecord = prisma as unknown as { feedback?: FeedbackDelegate };
    if (!prismaRecord.feedback || typeof prismaRecord.feedback.create !== 'function') {
      return NextResponse.json(
        { error: 'Prisma feedback model is not generated. Run npx prisma generate.' },
        { status: 500 }
      );
    }

    const item = await prismaRecord.feedback.create({
      data: {
        type,
        title,
        description,
        pageUrl: pageUrl || null,
        userEmail: userEmail || null,
      },
    });

    return NextResponse.json({ ok: true, id: item.id }, { status: 201 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Feedback POST error:', message, error);
    return NextResponse.json(
      { error: message || 'Failed to submit feedback.' },
      { status: 500 }
    );
  }
}