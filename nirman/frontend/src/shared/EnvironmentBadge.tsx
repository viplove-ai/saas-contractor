import { Box } from '@mui/material';
import { useEffect } from 'react';
import { tokens } from '../app/theme';

/**
 * Which deployment this is, when it is not the real one. Set at build time
 * (`VITE_APP_ENV`, a Docker build arg in fly.staging.toml) and absent in production.
 */
// `||`, not `??`: the production image passes the build arg through empty, not unset.
export const APP_ENV: string = (import.meta.env.VITE_APP_ENV as string | undefined) || 'production';

/**
 * A pill fixed to the top centre of every screen, on every build that is not production.
 *
 * <p>Staging holds a copy of the real records and looks exactly like the real app, which is
 * precisely how somebody ends up marking a real muster into it. The label is what tells the
 * two apart on a phone — the address bar is not shown in an installed app. It takes no clicks,
 * so it never stands between a thumb and the control under it, and the tab title carries the
 * same word for the switcher.</p>
 */
export function EnvironmentBadge() {
  const label = APP_ENV === 'production' ? null : APP_ENV.toUpperCase();

  useEffect(() => {
    if (!label) return undefined;
    const prefix = `[${label}] `;
    const apply = () => {
      if (!document.title.startsWith(prefix)) document.title = prefix + document.title;
    };
    apply();
    // Screens set their own titles; re-apply the prefix whenever one does.
    const titleEl = document.querySelector('title');
    const observer = titleEl ? new MutationObserver(apply) : null;
    if (titleEl && observer) observer.observe(titleEl, { childList: true });
    return () => observer?.disconnect();
  }, [label]);

  if (!label) return null;
  return (
    <Box
      role="status"
      aria-label={`${label} environment — test data, not the live app`}
      sx={{
        position: 'fixed',
        top: 'max(4px, env(safe-area-inset-top))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 2000,
        pointerEvents: 'none',
        px: 1.25,
        py: 0.25,
        borderRadius: 999,
        bgcolor: tokens.warn,
        color: '#fff',
        border: `1.5px solid ${tokens.ink}`,
        fontFamily: '"IBM Plex Mono", monospace',
        fontSize: '0.7rem',
        fontWeight: 700,
        letterSpacing: '0.12em',
        boxShadow: '2px 2px 0 rgba(20,24,29,0.25)',
      }}
    >
      {label} · TEST
    </Box>
  );
}
