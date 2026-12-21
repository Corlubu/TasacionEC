import { QueryClientProvider } from "@tanstack/react-query";
import {
  loggerLink,
  splitLink,
  httpBatchStreamLink,
  httpLink,
  httpSubscriptionLink,
  createTRPCClient,
} from "@trpc/client";
import { redactingConsole } from "~/trpc/redact";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import { useState } from "react";
import SuperJSON from "superjson";

import { AppRouter } from "~/server/trpc/root";
import { getQueryClient } from "./query-client";

// La sesión viaja en una cookie httpOnly (mismo origen), que el navegador
// envía solo; el token nunca pasa por JavaScript ni por la URL.
//
// Las operaciones que fijan o borran la cookie no pueden ir por el enlace en
// streaming: allí las cabeceras de la respuesta se envían antes de ejecutar el
// procedimiento y el Set-Cookie se perdería.
const SESSION_OPERATIONS = new Set(["login", "signup", "logout"]);

// Now, with the newer @trpc/tanstack-react-query package, we no longer need createTRPCReact.
// We use createTRPCContext instead.
const { TRPCProvider, useTRPC, useTRPCClient } = createTRPCContext<AppRouter>();

export { useTRPC, useTRPCClient };

function getBaseUrl() {
  if (typeof window !== "undefined") return window.location.origin;
  return `http://localhost:3000`;
}

export function TRPCReactProvider(props: { children: React.ReactNode }) {
  const queryClient = getQueryClient();

  const [trpcClient] = useState(() =>
    createTRPCClient<AppRouter>({
      links: [
        loggerLink({
          // Nunca escribir contraseñas ni tokens en la consola.
          console: redactingConsole,
          enabled: (op) =>
            process.env.NODE_ENV === "development" ||
            (op.direction === "down" && op.result instanceof Error),
        }),
        splitLink({
          condition: (op) => op.type === "subscription",
          false: splitLink({
            condition: (op) => SESSION_OPERATIONS.has(op.path),
            true: httpLink({
              transformer: SuperJSON,
              url: getBaseUrl() + "/trpc",
            }),
            false: httpBatchStreamLink({
              transformer: SuperJSON,
              url: getBaseUrl() + "/trpc",
            }),
          }),
          true: httpSubscriptionLink({
            transformer: SuperJSON,
            url: getBaseUrl() + "/trpc",
          }),
        }),
      ],
    }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        {props.children}
      </TRPCProvider>
    </QueryClientProvider>
  );
}
