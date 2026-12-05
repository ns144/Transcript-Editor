import { useEffect, useState } from "react";
import Icon from "./Icon";

// Light/dark toggle: sets data-theme on <html> (per STYLE-GUIDE.md §7)
// and persists the choice to localStorage.
export default function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "light");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("theme", theme); } catch { /* private mode */ }
  }, [theme]);

  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      className="icon-btn"
      title={`Switch to ${next} theme`}
      aria-label={`Switch to ${next} theme`}
      onClick={() => setTheme(next)}
    >
      <Icon name={theme === "dark" ? "moon" : "sun"} />
    </button>
  );
}