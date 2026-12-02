import React from "react";
import ReactDOM from "react-dom/client";

async function start() {
  // In a plain browser during development, fake the Tauri backend.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) (await import("./devmock")).installMock();
  const { default: App } = await import("./App");
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

start();
