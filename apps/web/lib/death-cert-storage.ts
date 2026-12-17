import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { promises as fs } from 'fs';
import path from 'path';
import { DEATH_CERT_FILENAME_RE } from './death-cert-url';

const DEFAULT_BUCKET = 'death-certificates';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB

const globalForStorage = globalThis as unknown as {
  __supabaseStorageAdmin?: SupabaseClient | null;
  __deathCertBucketReady?: Set<string>;
};

export function getSupabaseStorageConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_DEATH_CERT_BUCKET || DEFAULT_BUCKET).trim() || DEFAULT_BUCKET;
  return {
    url,
    serviceRoleKey,
    bucket,
    isConfigured: Boolean(url && serviceRoleKey),
  };
}

function getSupabaseAdminClient(): { client: SupabaseClient; bucket: string } | null {
  const cfg = getSupabaseStorageConfig();
  if (!cfg.isConfigured) return null;

  if (!globalForStorage.__supabaseStorageAdmin) {
    globalForStorage.__supabaseStorageAdmin = createClient(cfg.url, cfg.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return { client: globalForStorage.__supabaseStorageAdmin, bucket: cfg.bucket };
}

async function ensurePrivateBucket(client: SupabaseClient, bucket: string) {
  if (!globalForStorage.__deathCertBucketReady) {
    globalForStorage.__deathCertBucketReady = new Set<string>();
  }
  if (globalForStorage.__deathCertBucketReady.has(bucket)) return;

  const { data: existing, error: getErr } = await client.storage.getBucket(bucket);
  if (existing && !getErr) {
    globalForStorage.__deathCertBucketReady.add(bucket);
    return;
  }

  const { error: createErr } = await client.storage.createBucket(bucket, {
    public: false,
    fileSizeLimit: MAX_UPLOAD_BYTES,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  });

  if (createErr && !/already exists/i.test(createErr.message || '')) {
    throw new Error(`Supabase Storage bucket setup failed: ${createErr.message}`);
  }

  globalForStorage.__deathCertBucketReady.add(bucket);
}

function mimeFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

/**
 * Stores a verified Death Certificate file in private Supabase Storage when configured
 * (required on Vercel serverless), or falls back to local disk during local development.
 */
export async function uploadDeathCertificateFile(params: {
  fileName: string;
  buffer: Buffer;
  contentType: string;
}): Promise<{ url: string; storage: 'supabase' | 'local' }> {
  if (!DEATH_CERT_FILENAME_RE.test(params.fileName)) {
    throw new Error('Invalid death certificate filename.');
  }

  const supa = getSupabaseAdminClient();
  if (supa) {
    await ensurePrivateBucket(supa.client, supa.bucket);
    const { error } = await supa.client.storage
      .from(supa.bucket)
      .upload(params.fileName, params.buffer, {
        contentType: params.contentType,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      throw new Error(`Supabase Storage upload failed: ${error.message}`);
    }

    return {
      url: `/api/admin/inquiries/document/${params.fileName}`,
      storage: 'supabase',
    };
  }

  if (process.env.VERCEL === '1') {
    throw new Error(
      'Death Certificate cloud storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables.'
    );
  }

  // Local development fallback
  const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'death-certificates');
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, params.fileName), params.buffer);

  return {
    url: `/uploads/death-certificates/${params.fileName}`,
    storage: 'local',
  };
}

/**
 * Retrieves a stored Death Certificate by filename from private Supabase Storage
 * (falling back to local public/uploads/death-certificates for legacy local records).
 */
export async function downloadDeathCertificateFile(
  fileName: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!DEATH_CERT_FILENAME_RE.test(fileName)) {
    return null;
  }

  const supa = getSupabaseAdminClient();
  if (supa) {
    const { data, error } = await supa.client.storage.from(supa.bucket).download(fileName);
    if (!error && data) {
      const arrayBuf = await data.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        contentType: data.type || mimeFromFileName(fileName),
      };
    }
  }

  // Fallback to local file for existing dev records
  try {
    const localPath = path.join(process.cwd(), 'public', 'uploads', 'death-certificates', fileName);
    const buf = await fs.readFile(localPath);
    return {
      buffer: buf,
      contentType: mimeFromFileName(fileName),
    };
  } catch {
    return null;
  }
}
