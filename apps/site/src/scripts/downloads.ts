// Theme toggle (shared localStorage key with docs)
document.querySelector(".theme-btn")?.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("paprika-theme", next);
  } catch {}
});

// Mobile navigation menu
const menuBtn = document.querySelector<HTMLButtonElement>(".menu-btn");
const mobileNav = document.getElementById("mobile-nav");
menuBtn?.addEventListener("click", () => {
  const open = mobileNav?.classList.toggle("open") ?? false;
  menuBtn.setAttribute("aria-expanded", String(open));
});

// Client-side OS detection (progressive enhancement, no network calls)
function detectPlatform(): "linux" | "macos" | "windows" | null {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = (nav.userAgentData?.platform || navigator.userAgent || "").toLowerCase();
  if (raw.includes("win")) return "windows";
  if (raw.includes("mac")) return "macos";
  if (raw.includes("linux") && !raw.includes("android")) return "linux";
  return null;
}

const detected = detectPlatform();
if (detected) {
  const card = document.querySelector<HTMLElement>(`[data-os-card="${detected}"]`);
  if (card) card.dataset.recommended = "true";
}

// Copy button for Docker command
for (const btn of document.querySelectorAll<HTMLButtonElement>("button[data-copy-cmd]")) {
  btn.addEventListener("click", async () => {
    const code = btn.closest(".cmd-box")?.querySelector("code")?.textContent ?? "";
    const before = btn.textContent ?? "";
    const copied = btn.dataset.copied || "Copied";
    try {
      await navigator.clipboard.writeText(code);
      btn.textContent = copied;
      setTimeout(() => {
        btn.textContent = before;
      }, 1500);
    } catch {}
  });
}
