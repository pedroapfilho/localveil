import "@repo/ui/globals.css";

import { I18nProvider } from "@repo/i18n";
import { Toaster } from "@repo/ui/components/sonner";
import { ThemeProvider } from "@repo/ui/compositions/theme-provider";
import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import { lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { createRedactionPool } from "./worker-pool";

const DataToggle = import.meta.env.DEV
  ? lazy(async () => {
      const toggle = await import("./dev/data-toggle");

      return { default: toggle.DataToggle };
    })
  : () => null;

const container = document.querySelector("#root");

if (container === null) {
  throw new Error("index.html is missing its #root element");
}

createRoot(container).render(
  <StrictMode>
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          storageKey="localveil-theme"
        >
          <I18nProvider>
            <App createPool={createRedactionPool} />

            <Toaster />

            <DataToggle />
          </I18nProvider>
        </ThemeProvider>
      </MotionConfig>
    </LazyMotion>
  </StrictMode>,
);
