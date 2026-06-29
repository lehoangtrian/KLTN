import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { trackPageView } from '../api/activity';

export default function usePageViewTracker() {
  const location = useLocation();
  const prevPath = useRef(null);

  useEffect(() => {
    const path = location.pathname + location.search;
    if (path === prevPath.current) return; 
    trackPageView(path, prevPath.current || document.referrer || undefined);
    prevPath.current = path;
  }, [location]);
}
