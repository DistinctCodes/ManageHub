'use client';

// Shared offline banner (#2321): lives outside components/admin and renders in the
// normal layout flow (sticky, not fixed), so it never covers the page header.
import { useEffect, useState } from 'react';

export function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-0 z-40 w-full bg-amber-500 px-4 py-2 text-center text-sm font-medium text-black"
    >
      You are offline. Changes will not be saved until your connection returns.
    </div>
  );
}

export default OfflineBanner;
