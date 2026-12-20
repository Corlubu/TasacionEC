/// <reference types="vinxi/types/client" />

import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";

import "./styles.css";

import { createRouter } from "./router";
import { initializeOfflineSync } from "~/stores/offline-store";

// Set up a Router instance
const router = createRouter();

// Initialize offline sync listeners
initializeOfflineSync();

// Reenvío de la consola del navegador al servidor (solo en desarrollo).
if (import.meta.env.DEV) {
  void import("virtual:console-forward");
}

// Service worker (PWA) solo en producción. En desarrollo un worker registrado
// puede servir HTML o módulos de una sesión anterior de Vite y provocar
// errores como "No matching HTML proxy module found": se desregistra y se
// borran sus cachés.
if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch((error) => {
        console.warn("No se pudo registrar el service worker:", error);
      });
    });
  } else {
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) void registration.unregister();
    });
    if ("caches" in window) {
      void caches.keys().then((keys) => {
        for (const key of keys) void caches.delete(key);
      });
    }
  }
}

const rootElement = document.getElementById("root")!;
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <RouterProvider router={router} />
    </React.StrictMode>,
  );
}
