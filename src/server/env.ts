import { z } from "zod";

// Cargar el archivo .env de forma nativa (Soportado en Node >= 20.12)
// Usamos un try/catch por si el archivo no existe (como pasaría en producción)
try {
  process.loadEnvFile();
} catch (error) {
  // Ignoramos el error, asumimos que las variables ya están inyectadas en el sistema
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production"]),
  BASE_URL: z.string().optional(),
  BASE_URL_OTHER_PORT: z.string().optional(),
  ADMIN_PASSWORD: z.string(),
  // Un secreto corto permite falsificar tokens por fuerza bruta.
  JWT_SECRET: z.string().min(32, "JWT_SECRET debe tener al menos 32 caracteres"),
  OPENAI_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash"),
  // Opcional: endpoint alternativo (proxy corporativo o servidor de pruebas).
  GEMINI_BASE_URL: z.string().url().optional(),

  // Almacenamiento S3 compatible. El bucket debe ser privado.
  S3_ENDPOINT: z.string().url(),
  // Endpoint visto desde el navegador, si difiere del interno (Docker/K8s).
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("property-photos"),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),

  // Plazo objetivo (horas) para que un supervisor resuelva un informe enviado.
  REVIEW_SLA_HOURS: z.coerce.number().int().positive().default(48),
});

export const env = envSchema.parse(process.env);
