import { ManagerShell } from "./components/ManagerShell.js";
import { useManager } from "./hooks/useManager.js";
import { HomePage } from "./pages/HomePage.js";
import { ThemeLinkDialog } from "./components/ThemeLinkDialog.js";

export function App(): JSX.Element {
  const manager = useManager();
  return (
    <ManagerShell>
      <HomePage manager={manager} />
      <ThemeLinkDialog />
    </ManagerShell>
  );
}
