import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
if (localStorage.getItem("theme") === "light") document.documentElement.dataset.theme = "light";
createRoot(document.getElementById("root")!).render(<App />);
