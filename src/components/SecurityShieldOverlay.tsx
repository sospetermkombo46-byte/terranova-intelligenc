import React, { useCallback, useEffect, useRef, useState } from 'react';

export const SECURITY_VANISH_DURATION_MS = 5 * 60 * 1000; // 5 minutes (300,000 ms)

interface SecurityShieldWrapperProps {
  actorName?: string;
  children: React.ReactNode;
}

/**
 * TerraNova Hardened Anti-Inspection, Anti-Frontend-Tampering & 5-Minute Attack Vanish Shield.
 * Intercepts code/DOM inspection shortcuts (F12, Ctrl/Cmd+Shift+I/J/C/K/E/M, Ctrl/Cmd+Alt+I/J/C/U,
 * Ctrl/Cmd+U/S), unauthorized DOM/script/designMode/contentEditable injection attempts, and backend
 * attack lockdowns, immediately unmounting the entire application DOM for 5 minutes (300 seconds)
 * and logging the security incident server-side.
 * Safely preserves normal mouse/touch interactions, split-screen resizing, and GIS map controls.
 */
const VANISH_STORAGE_KEY = 'terranova_shield_vanish_until';

function readStoredVanishUntil(): number {
  try {
    const raw = window.sessionStorage.getItem(VANISH_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= Date.now()) {
      window.sessionStorage.removeItem(VANISH_STORAGE_KEY);
      return 0;
    }
    return Math.min(parsed, Date.now() + SECURITY_VANISH_DURATION_MS);
  } catch {
    return 0;
  }
}

export const SecurityShieldWrapper: React.FC<SecurityShieldWrapperProps> = ({
  actorName = 'visitor',
  children,
}) => {
  const initialUntil = typeof window !== 'undefined' ? readStoredVanishUntil() : 0;
  const [vanished, setVanished] = useState(initialUntil > Date.now());
  const timerRef = useRef<number | null>(null);
  const vanishUntilRef = useRef<number>(initialUntil);
  const lastAlertRef = useRef<number>(0);

  const scheduleRestore = useCallback((targetUntil: number) => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
    const remaining = Math.max(1000, targetUntil - Date.now());
    timerRef.current = window.setTimeout(() => {
      if (Date.now() >= vanishUntilRef.current - 50) {
        vanishUntilRef.current = 0;
        try {
          window.sessionStorage.removeItem(VANISH_STORAGE_KEY);
        } catch {
          // ignore
        }
        setVanished(false);
        timerRef.current = null;
      }
    }, remaining);
  }, []);

  useEffect(() => {
    if (vanishUntilRef.current > Date.now()) {
      setVanished(true);
      scheduleRestore(vanishUntilRef.current);
    }
  }, [scheduleRestore]);

  const triggerVanish = useCallback(
    (reason: string, durationMs: number = SECURITY_VANISH_DURATION_MS, notifyBackend = true) => {
      const now = Date.now();
      const clampedDuration = Math.max(1000, Math.min(SECURITY_VANISH_DURATION_MS, durationMs));
      const nextUntil = Math.max(vanishUntilRef.current, now + clampedDuration);
      vanishUntilRef.current = nextUntil;
      try {
        window.sessionStorage.setItem(VANISH_STORAGE_KEY, String(nextUntil));
      } catch {
        // ignore
      }

      setVanished(true);

      if (notifyBackend && now - lastAlertRef.current >= 2000) {
        lastAlertRef.current = now;
        fetch('/api/security/client-alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            trigger: reason,
            actor: actorName,
            severity: 'attack',
            triggerLockdown: true,
          }),
        }).catch(() => {});
      }

      scheduleRestore(nextUntil);
    },
    [actorName, scheduleRestore]
  );

  useEffect(() => {
    try {
      if (document.designMode && document.designMode.toLowerCase() === 'on') {
        document.designMode = 'off';
      }
    } catch {
      // ignore if restricted
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // Block F12, DevTools inspect shortcuts (Windows/Linux/macOS), View Source (Ctrl+U), Save Page (Ctrl+S)
      if (
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c', 'k', 'e', 'm'].includes(key)) ||
        (ctrlOrMeta && e.altKey && ['i', 'j', 'c', 'u'].includes(key)) ||
        (ctrlOrMeta && ['u', 's'].includes(key))
      ) {
        e.preventDefault();
        e.stopPropagation();
        triggerVanish(`Blocked frontend inspection/editing shortcut (${e.key.toUpperCase()})`);
      }
    };

    // Silently suppress browser inspect context menu outside inputs and GIS context controls
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-allow-gis-context="true"]') ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };

    const onDragStart = (e: DragEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-allow-gis-context="true"]')) return;
      if (target?.tagName === 'IMG' || target?.tagName === 'A') {
        e.preventDefault();
      }
    };

    // Guard DOM against unauthorized script injection or contentEditable/designMode frontend editing
    const domObserver = new MutationObserver((mutations) => {
      try {
        if (document.designMode && document.designMode.toLowerCase() === 'on') {
          document.designMode = 'off';
          triggerVanish('Blocked unauthorized document.designMode frontend editing attack');
          return;
        }
      } catch {
        // ignore
      }

      for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'contenteditable') {
          const el = m.target as HTMLElement | null;
          if (el && el.getAttribute('contenteditable') !== null && el.getAttribute('contenteditable') !== 'false') {
            el.removeAttribute('contenteditable');
            triggerVanish('Blocked unauthorized contentEditable frontend tampering attempt');
            return;
          }
        }
        if (m.type === 'childList') {
          for (const node of Array.from(m.addedNodes)) {
            if (node instanceof HTMLElement) {
              if (node.tagName === 'SCRIPT') {
                const src = node.getAttribute('src') || '';
                const isViteInternal = src.startsWith('/@vite') || src.startsWith('/src/') || src.startsWith('/assets/');
                if (!isViteInternal) {
                  node.remove();
                  triggerVanish('Blocked unauthorized runtime <script> injection attack');
                  return;
                }
              }
              if (node.hasAttribute('contenteditable') && node.getAttribute('contenteditable') !== 'false') {
                node.removeAttribute('contenteditable');
                triggerVanish('Blocked injected contentEditable frontend tampering node');
                return;
              }
            }
          }
        }
      }
    });

    if (document.documentElement) {
      domObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['contenteditable'],
      });
    }

    const onCustomShieldEvent = (ev: Event) => {
      const customEv = ev as CustomEvent<{
        reason?: string;
        durationMs?: number;
        notifyBackend?: boolean;
      }>;
      triggerVanish(
        customEv.detail?.reason || 'Security breach / attack detected',
        customEv.detail?.durationMs ?? SECURITY_VANISH_DURATION_MS,
        customEv.detail?.notifyBackend ?? true
      );
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('terranova:security-vanish', onCustomShieldEvent);

    return () => {
      domObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('terranova:security-vanish', onCustomShieldEvent);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [triggerVanish]);

  if (vanished) {
    return (
      <div
        className="fixed inset-0 z-[99999] bg-black select-none cursor-none"
        aria-hidden="true"
      />
    );
  }

  return <>{children}</>;
};

export function dispatchSecurityVanish(
  reason: string,
  durationMs: number = SECURITY_VANISH_DURATION_MS,
  notifyBackend = true
): void {
  window.dispatchEvent(
    new CustomEvent('terranova:security-vanish', {
      detail: { reason, durationMs, notifyBackend },
    })
  );
}
