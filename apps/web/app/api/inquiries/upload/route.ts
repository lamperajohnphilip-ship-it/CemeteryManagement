import { NextResponse } from 'next/server';
import path from 'path';
import crypto from 'crypto';
import { getCurrentAdmin } from '../../../../lib/auth';
import { getVerifiedEmailCookie } from '../../../../lib/email-verification-token';
import { uploadDeathCertificateFile } from '../../../../lib/death-cert-storage';

export const runtime = 'nodejs';

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
];

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB

function detectVerifiedDocumentType(buffer: Buffer): { ext: '.pdf' | '.jpg' | '.png'; mime: string } | null {
  if (buffer.length < 5) return null;
  // PDF: "%PDF-"
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { ext: '.pdf', mime: 'application/pdf' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  return null;
}

export async function POST(request: Request) {
  try {
    // Require either an authenticated administrator or a verified citizen email session
    const [adminSession, verifiedEmail] = await Promise.all([
      getCurrentAdmin(),
      getVerifiedEmailCookie(),
    ]);

    if (!adminSession && !verifiedEmail) {
      return NextResponse.json(
        {
          success: false,
          message: 'Please verify your email address (or sign in as administrator) before uploading documents.',
        },
        { status: 401 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, message: 'No file provided.' },
        { status: 400 }
      );
    }

    if (file.size <= 0) {
      return NextResponse.json(
        { success: false, message: 'Uploaded file is empty.' },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { success: false, message: 'File exceeds maximum allowed size of 15MB.' },
        { status: 400 }
      );
    }

    const originalName = path.basename(file.name || 'document');
    const ext = path.extname(originalName).toLowerCase();

    const isMimeAllowed = ALLOWED_MIME_TYPES.includes((file.type || '').toLowerCase());
    const isExtAllowed = ALLOWED_EXTENSIONS.includes(ext);

    // Require BOTH MIME type and file extension to be on the strict allowlist
    if (!isMimeAllowed || !isExtAllowed) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid file format. Please upload a PDF, JPG, or PNG document.',
        },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const verifiedType = detectVerifiedDocumentType(buffer);
    if (!verifiedType) {
      return NextResponse.json(
        {
          success: false,
          message: 'File contents do not match a valid PDF, JPG, or PNG document.',
        },
        { status: 400 }
      );
    }

    // Derive extension strictly from verified magic bytes, never trusting client extension
    const safeExt = verifiedType.ext;
    const randomSuffix = crypto.randomBytes(8).toString('hex');
    const safeFileName = `dc_${Date.now()}_${randomSuffix}${safeExt}`;

    const stored = await uploadDeathCertificateFile({
      fileName: safeFileName,
      buffer,
      contentType: verifiedType.mime,
    });

    return NextResponse.json({
      success: true,
      url: stored.url,
      storage: stored.storage,
      fileName: originalName,
      mime: verifiedType.mime,
      size: file.size,
    });
  } catch (error: any) {
    console.error('Error uploading death certificate:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'File upload failed.' },
      { status: 500 }
    );
  }
}
