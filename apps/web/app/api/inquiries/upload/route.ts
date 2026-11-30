import { NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';

export const runtime = 'nodejs';

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
];

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, message: 'No file provided.' },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { success: false, message: 'File exceeds maximum allowed size of 15MB.' },
        { status: 400 }
      );
    }

    const originalName = file.name || 'document';
    const ext = path.extname(originalName).toLowerCase();

    const isMimeAllowed = ALLOWED_MIME_TYPES.includes(file.type.toLowerCase());
    const isExtAllowed = ALLOWED_EXTENSIONS.includes(ext);

    if (!isMimeAllowed && !isExtAllowed) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid file format. Please upload a PDF, JPG, or PNG document.',
        },
        { status: 400 }
      );
    }

    // Determine safe extension
    const safeExt = ext || (file.type.includes('pdf') ? '.pdf' : file.type.includes('png') ? '.png' : '.jpg');
    const safeFileName = `dc_${Date.now()}_${Math.random().toString(36).substring(2, 9)}${safeExt}`;

    // Target upload folder in public directory
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'death-certificates');
    await fs.mkdir(uploadDir, { recursive: true });

    const filePath = path.join(uploadDir, safeFileName);
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(filePath, buffer);

    const publicUrl = `/uploads/death-certificates/${safeFileName}`;

    return NextResponse.json({
      success: true,
      url: publicUrl,
      fileName: originalName,
      mime: file.type || (safeExt === '.pdf' ? 'application/pdf' : 'image/jpeg'),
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
