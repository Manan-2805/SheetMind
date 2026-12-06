import { createRoot } from "react-dom/client";
import { createHashRouter, RouterProvider } from "react-router-dom";

import App from "./App.tsx";
import "./index.css";
import "@materials/materials.css";

if (window.location.protocol !== "file:" && window.location.pathname !== "/") {
  window.history.replaceState(null, "", `/${window.location.hash}`);
}

const router = createHashRouter([{ path: "*", element: <App /> }]);
const root = document.getElementById("root");
if (!root) throw new Error("SheetMind root element is missing");
createRoot(root).render(<RouterProvider router={router} />);
