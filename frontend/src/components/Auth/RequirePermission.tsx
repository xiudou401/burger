import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../store/auth/hooks/useAuth';
import { hasPermission, type Permission } from '../../types/permissions';
import AuthLoadingFallback from './AuthLoadingFallback';

interface RequirePermissionProps {
  permission: Permission;
}

const RequirePermission = ({ permission }: RequirePermissionProps) => {
  const user = useAuth((ctx) => ctx.user);
  const isAuthenticated = useAuth((ctx) => ctx.isAuthenticated);
  const isAuthLoading = useAuth((ctx) => ctx.isAuthLoading);
  const revalidateSession = useAuth((ctx) => ctx.revalidateSession);
  const location = useLocation();
  const revalidationRef = useRef<Promise<unknown> | null>(null);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [didRevalidationFail, setDidRevalidationFail] = useState(false);

  useEffect(() => {
    if (isAuthLoading || !isAuthenticated) {
      return;
    }

    let isActive = true;

    setDidRevalidationFail(false);
    setIsRevalidating(true);

    // Reuse the request, but subscribe again when StrictMode replays the effect.
    revalidationRef.current ??= revalidateSession();
    revalidationRef.current
      .catch(() => {
        if (!isActive) return;

        setDidRevalidationFail(true);
      })
      .finally(() => {
        if (!isActive) return;

        setIsRevalidating(false);
      });

    return () => {
      isActive = false;
    };
  }, [isAuthenticated, isAuthLoading, revalidateSession]);

  if (isAuthLoading || isRevalidating) {
    return <AuthLoadingFallback />;
  }

  if (!isAuthenticated || didRevalidationFail) {
    return <Navigate to="/admin/login" replace state={{ from: location }} />;
  }

  if (!hasPermission(user, permission)) {
    if (hasPermission(user, 'view_orders')) {
      return <Navigate to="/admin/orders" replace />;
    }

    return <Navigate to="/admin/login?error=Admin access required" replace />;
  }

  return <Outlet />;
};

export default RequirePermission;
