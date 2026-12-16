import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isStatic } from "./api";
import { Home } from "./components/HomePage";
import "./styles.css";

// Each run's page is below /r/<repo>/<run>/; the root lists the runs. A
// static export is one run's page wherever it is hosted.
const inRun = isStatic() || /\/r\/[^/]+\/[^/]+\/$/.test(location.pathname);
createRoot(document.getElementById("root")!).render(inRun ? <App /> : <Home />);
