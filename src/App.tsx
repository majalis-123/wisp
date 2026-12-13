import { AppRouter } from "./app/router";
import { AppLockProvider } from "@/features/lock/AppLockContext";

export function App() {
  return (
    <AppLockProvider>
      <AppRouter />
    </AppLockProvider>
  );
}
