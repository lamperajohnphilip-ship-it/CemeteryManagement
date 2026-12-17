import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../../../../lib/auth';
import { DEATH_CERT_FILENAME_RE } from '../../../../../../lib/death-cert-url';
import { downloadDeathCertificateFile } from '../../../../../../lib/death-cert-storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/inquiries/document/[filename]
 * Admin-only streaming endpoint for Death Certificate documents stored in private Supabase Storage
 * (or legacy local uploads). Never publicly accessible without an active admin session.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ filename: string }> }
) {
  try {
    try {
      await requireAdmin();
    } catch (authErr: any) {
      return NextResponse.json(
        { success: false, error: authErr?.message || 'Unauthorized' },
        { status: 401 }
      );
    }

    const { filename } = await context.params;
    const cleanName = (filename || '').trim();
    if (!DEATH_CERT_FILENAME_RE.test(cleanName)) {
      return NextResponse.json(
        { success: false, error: 'Invalid document reference.' },
        { status: 400 }
      );
    }

    const file = await downloadDeathCertificateFile(cleanName);
    if (!file) {
      return NextResponse.json(
        { success: false, error: 'Death Certificate document not found.' },
        { status: 404 }
      );
    }

    const url = new URL(request.url);
    const asDownload = url.searchParams.get('download') === '1';

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Length': String(file.buffer.byteLength),
        'Content-Disposition': `${asDownload ? 'attachment' : 'inline'}; filename="${cleanName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store, max-age=0',
      },
    });
  } catch (error: any) {
    console.error('[Death Certificate Document Stream Error]:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to retrieve document.' },
      { status: 500 }
    );
  }
}
