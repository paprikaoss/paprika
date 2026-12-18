import { useHotkey } from "@tanstack/react-hotkeys";
import { useNavigate } from "@tanstack/react-router";
import { isOwnerSignedIn, useAuthState } from "@/data/queries/auth";

/** Ctrl+, (Cmd+, on macOS) opens the settings from anywhere, only while the owner is signed in. */
export function SettingsHotkey() {
  const auth = useAuthState();
  const navigate = useNavigate();
  const enabled = isOwnerSignedIn(auth.data);
  useHotkey("Mod+,", () => void navigate({ to: "/settings" }), { enabled });
  return null;
}
