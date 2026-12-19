import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { env } from "~/server/env";

// El proveedor por defecto de @ai-sdk/google lee GOOGLE_GENERATIVE_AI_API_KEY,
// mientras que la app valida GEMINI_API_KEY. Se pasa la clave explícitamente
// para que la variable validada sea la que realmente se usa.
const google = createGoogleGenerativeAI({
  apiKey: env.GEMINI_API_KEY,
  baseURL: env.GEMINI_BASE_URL,
});

/** Modelo para la redacción de informes; configurable con GEMINI_MODEL. */
export const reportModel = google(env.GEMINI_MODEL);
