import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { put } from '@vercel/blob';
import { requireAdmin } from '../../../../../lib/auth';
import type { ShowcaseMediaType } from '../../../../../lib/cemetery-showcase';

export const runtime = 'nodejs';

// Keep safely under Vercel's 4.5 MB serverless request body limit
const MAX_UPLOAD_BYTES = 4.2 * 1024 * 1024;

interface DetectedMedia {
  ext: 'jpg' | 'png' | 'webp' | 'gif' | 'mp4' | 'webm';
  mime: string;
  mediaType: ShowcaseMediaType;
}

function detectMediaType(buffer: Buffer): DetectedMedia | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg', mediaType: 'image' };
  }
  // PNG: 89 50 4E 47
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png', mediaType: 'image' };
  }
  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif', mediaType: 'gif' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp', mediaType: 'image' };
  }
  // MP4 / MOV ISO BMFF: ....ftyp
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { ext: 'mp4', mime: 'video/mp4', mediaType: 'video' };
  }
  // WebM / EBML: 1A 45 DF A3
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return { ext: 'webm', mime: 'video/webm', mediaType: 'video' };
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
      { success: false, error: 'Could not authenticate media upload.' },
      { status: 500 }
    );
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      {
        success: false,
        error:
          'Cloud media storage (BLOB_READ_WRITE_TOKEN) is not configured. You can still paste an HTTPS image/GIF/video URL directly.',
      },
      { status: 503 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'Please select an image, GIF, or video file to upload.' },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { success: false, error: 'The selected file is empty.' },
        { status: 400 }
      );
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error:
            'File exceeds the 4.2 MB direct upload limit. Please compress the file or paste a hosted HTTPS URL.',
        },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const detected = detectMediaType(buffer);

    if (!detected) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unsupported media format. Please upload JPG, PNG, WebP, GIF, MP4, or WebM.',
        },
        { status: 400 }
      );
    }

    const id = crypto.randomBytes(10).toString('hex');
    const pathname = `showcase-media/showcase-${Date.now()}-${id}.${detected.ext}`;

    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: detected.mime,
      addRandomSuffix: false,
    });

    return NextResponse.json({
      success: true,
      url: blob.url,
      mediaType: detected.mediaType,
      size: buffer.length,
    });
  } catch (error) {
    console.error('API Error uploading showcase media to Vercel Blob:', error);
    return NextResponse.json(
      { success: false, error: 'Could not upload showcase media.' },
      { status: 500 }
    );
  }
}

