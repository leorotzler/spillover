import React from "react";
import ReactDOM from "react-dom/client";

async function start() {
  // In a plain browser during development, fake the Tauri backend.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) (await import("./devmock")).installMock();
  const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
  // The fullscreen presentation window loads the same page under its own label.
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const isPresentation = getCurrentWindow().label === "presentation" || new URLSearchParams(location.search).get("window") === "presentation";
  if (isPresentation) {
    const { PresentWindow } = await import("./components/browse/PresentWindow");
    root.render(<PresentWindow />);
    return;
  }
  const { default: App } = await import("./App");
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

start();
