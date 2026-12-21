import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { getQueryClient } from "~/trpc/query-client";

interface User {
  id: number;
  email: string;
  name: string;
  role: string;
}

// El token de sesión NO se guarda aquí: vive en una cookie httpOnly que
// JavaScript no puede leer. Este store solo conserva los datos del usuario
// para pintar la interfaz; el servidor sigue validando cada petición.
interface AuthStore {
  user: User | null;
  setAuth: (user: User) => void;
  clearAuth: () => void;
  isAuthenticated: () => boolean;
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      user: null,
      // Al cambiar de sesión se vacía la caché de consultas: las claves ya no
      // incluyen el token, así que de otro modo un usuario podría ver por un
      // instante datos en caché del anterior.
      setAuth: (user: User) => {
        getQueryClient().clear();
        set({ user });
      },
      clearAuth: () => {
        getQueryClient().clear();
        set({ user: null });
      },
      isAuthenticated: () => get().user !== null,
    }),
    {
      // Nombre nuevo: descarta el almacenamiento anterior, que incluía el token.
      name: "tasacionec-user",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ user: state.user }),
    }
  )
);

// Limpia el almacenamiento de versiones anteriores, que guardaba el token.
if (typeof window !== "undefined") {
  window.localStorage.removeItem("tasacionec-auth");
}
