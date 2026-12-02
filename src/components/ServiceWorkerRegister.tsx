"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js. In development caching is disabled inside the worker (?dev=1).
 * Also marks `<html data-hydrated>` once React has hydrated the page, so end-to-end tests can wait for it before
 * typing or clicking (input before hydration is lost on slow devices/CI runners).
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
    if (!("serviceWorker" in navigator)) return;
    const url = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1";
    const register = () => navigator.serviceWorker.register(url, { scope: "/" }).catch(() => {});
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
