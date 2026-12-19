import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "~/server/env";

/**
 * Almacenamiento de objetos (S3 compatible: SeaweedFS en local, Supabase u
 * otro proveedor en producción).
 *
 * El bucket debe ser PRIVADO: fotos, escrituras y avalúos contienen datos
 * personales. Nunca se construyen URLs públicas; todo acceso pasa por una URL
 * firmada de corta duración que el servidor emite tras comprobar permisos.
 */

function makeClient(endpoint: string) {
  return new S3Client({
    region: env.S3_REGION,
    endpoint,
    forcePathStyle: true,
    // El AWS SDK v3 añade por defecto un checksum CRC32 (del cuerpo vacío) a
    // las URLs prefirmadas y el servidor responde "BadDigest" al subir el
    // archivo real. Solo se calcula cuando la operación lo exige.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY,
    },
  });
}

/** Cliente para operaciones del servidor (endpoint interno). */
export const s3Client = makeClient(env.S3_ENDPOINT);

/**
 * Cliente solo para firmar URLs que abrirá el navegador. En Docker/Kubernetes
 * el endpoint interno (p. ej. http://s3:8333) no es accesible desde fuera, por
 * eso existe S3_PUBLIC_ENDPOINT.
 */
const browserSigner = env.S3_PUBLIC_ENDPOINT
  ? makeClient(env.S3_PUBLIC_ENDPOINT)
  : s3Client;

export const STORAGE_BUCKET = env.S3_BUCKET;

/** Origen del endpoint interno (lo usa el generador de PDF para las fotos). */
export const internalStorageOrigin = new URL(env.S3_ENDPOINT).origin;

const DOWNLOAD_TTL_SECONDS = 60 * 60; // 1 hora
const UPLOAD_TTL_SECONDS = 10 * 60; // 10 minutos

export function signedUploadUrl(key: string, contentType: string) {
  return getSignedUrl(
    browserSigner,
    new PutObjectCommand({
      Bucket: STORAGE_BUCKET,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: UPLOAD_TTL_SECONDS },
  );
}

export function signedDownloadUrl(
  key: string,
  options: { fileName?: string; internal?: boolean } = {},
) {
  const disposition = options.fileName
    ? `inline; filename="${options.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`
    : undefined;
  return getSignedUrl(
    options.internal ? s3Client : browserSigner,
    new GetObjectCommand({
      Bucket: STORAGE_BUCKET,
      Key: key,
      ResponseContentDisposition: disposition,
    }),
    { expiresIn: DOWNLOAD_TTL_SECONDS },
  );
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType: string,
) {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: STORAGE_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.length,
    }),
  );
}

export async function getObjectBuffer(key: string): Promise<Buffer> {
  const res = await s3Client.send(
    new GetObjectCommand({ Bucket: STORAGE_BUCKET, Key: key }),
  );
  if (!res.Body) throw new Error(`Objeto vacío: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

export async function deleteObject(key: string) {
  await s3Client.send(
    new DeleteObjectCommand({ Bucket: STORAGE_BUCKET, Key: key }),
  );
}

/** Valor que se guarda en las columnas `url` heredadas: no es accesible. */
export function storageRef(key: string) {
  return `s3://${STORAGE_BUCKET}/${key}`;
}

/**
 * Clave de un objeto a partir de lo guardado en la base. Las filas antiguas
 * guardaban una URL pública completa (".../property-photos/<clave>").
 */
export function keyFromStored(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const prefix = `s3://${STORAGE_BUCKET}/`;
  if (stored.startsWith(prefix)) return stored.slice(prefix.length);
  const marker = `/${STORAGE_BUCKET}/`;
  const i = stored.indexOf(marker);
  if (i >= 0) return decodeURIComponent(stored.slice(i + marker.length));
  return stored.startsWith("http") ? null : stored;
}

/** Sustituye `url` por una URL firmada en una lista de fotos. */
export async function withSignedPhotoUrls<
  T extends { minioKey: string; url: string },
>(photos: T[], options: { internal?: boolean } = {}): Promise<T[]> {
  return Promise.all(
    photos.map(async (p) => ({
      ...p,
      url: await signedDownloadUrl(p.minioKey, options),
    })),
  );
}
