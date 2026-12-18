import { useHotkey } from "@tanstack/react-hotkeys";
import { useNavigate } from "@tanstack/react-router";
import { useAuthState } from "@/data/queries/auth";

/** Ctrl+, (Cmd+, on macOS) opens Settings from anywhere (full settings with login on, or Fonts/Team when login is off). */
export function SettingsHotkey() {
  const auth = useAuthState();
  const navigate = useNavigate();
  const signedIn = auth.data?.login === true && auth.data.state === "unlocked" && auth.data.authenticated;
  const enabled = signedIn || auth.data?.login === false;
  useHotkey("Mod+,", () => void navigate({ to: "/settings", search: signedIn ? {} : { section: "team" } }), { enabled });
  return null;
}
