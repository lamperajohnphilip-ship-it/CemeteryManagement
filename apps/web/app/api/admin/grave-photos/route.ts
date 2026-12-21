import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { put } from '@vercel/blob';
import { requireAdmin } from '../../../../lib/auth';

export const runtime = 'nodejs';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // 4 MB safety limit

function detectImageType(buffer: Buffer): { ext: 'jpg' | 'png' | 'webp'; mime: string } | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof Error && error.message.includes('Unauthorized')) {
      return NextResponse.json(
        { success: false, error: 'Administrator authentication required.' },
        { status: 401 }
      );
    }
    return NextResponse.json(
      { success: false, error: 'Could not authenticate photo upload.' },
      { status: 500 }
    );
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { success: false, fallback: true, error: 'Cloud blob storage is not configured.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as { dataUrl?: unknown } | null;
    if (!body || typeof body.dataUrl !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Missing image data.' },
        { status: 400 }
      );
    }

    const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(body.dataUrl);
    if (!match || !match[1]) {
      return NextResponse.json(
        { success: false, error: 'Invalid base64 image format.' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Photo must be smaller than 4 MB.' },
        { status: 413 }
      );
    }

    const detected = detectImageType(buffer);
    if (!detected) {
      return NextResponse.json(
        { success: false, error: 'Unsupported image type. Use JPG, PNG, or WebP.' },
        { status: 400 }
      );
    }

    const id = crypto.randomBytes(10).toString('hex');
    const pathname = `grave-photos/grave-${Date.now()}-${id}.${detected.ext}`;

    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: detected.mime,
      addRandomSuffix: false,
    });

    return NextResponse.json({
      success: true,
      url: blob.url,
    });
  } catch (error) {
    console.error('API Error uploading grave photo to Vercel Blob:', error);
    return NextResponse.json(
      { success: false, error: 'Could not upload grave photo.' },
      { status: 500 }
    );
  }
}
