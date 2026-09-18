import { useEffect } from "react";
import { useLocation } from "wouter";

/** Legacy /login route — immediately redirect to Clerk's /sign-in page. */
export default function LoginPage() {
  const [, navigate] = useLocation();

  useEffect(() => {
    navigate("/sign-in", { replace: true });
  }, [navigate]);

  return null;
}
