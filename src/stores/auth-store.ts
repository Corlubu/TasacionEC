import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { getQueryClient } from "~/trpc/query-client";

interface User {
  id: number;
  email: string;
  name: string;
  role: string;
}

interface AuthStore {
  token: string | null;
  user: User | null;
  setAuth: (token: string, user: User) => void;
  clearAuth: () => void;
  isAuthenticated: () => boolean;
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      // Al cambiar de sesión se vacía la caché de consultas: las claves ya no
      // incluyen el token, así que de otro modo un usuario podría ver por un
      // instante datos en caché del anterior.
      setAuth: (token: string, user: User) => {
        getQueryClient().clear();
        set({ token, user });
      },
      clearAuth: () => {
        getQueryClient().clear();
        set({ token: null, user: null });
      },
      isAuthenticated: () => get().token !== null,
    }),
    {
      name: "tasacionec-auth",
      storage: createJSONStorage(() => localStorage),
    }
  )
);
