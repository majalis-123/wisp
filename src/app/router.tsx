import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
import { RoomProvider } from "@/features/room/useRoom";
import { LockGate } from "@/features/lock/LockGate";
import { useAppLock } from "@/features/lock/AppLockContext";
import { EntrancePage } from "@/pages/EntrancePage";
import { PairHostPage } from "@/pages/PairHostPage";
import { PairJoinPage } from "@/pages/PairJoinPage";
import { RoomPage } from "@/pages/RoomPage";
import { ClosedPage } from "@/pages/ClosedPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { DecoyRoomPage } from "@/pages/DecoyRoomPage";

function AppRoutes() {
  const { decoyMode } = useAppLock();
  if (decoyMode) return <DecoyRoomPage />;
  return (
    <Routes>
      <Route path="/" element={<EntrancePage />} />
      <Route path="/pair/host" element={<PairHostPage />} />
      <Route path="/pair/join" element={<PairJoinPage />} />
      <Route path="/waiting" element={<Navigate to="/room" replace />} />
      <Route path="/room" element={<RoomPage />} />
      <Route path="/closed" element={<ClosedPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <RoomProvider>
        <LockGate>
          <AppRoutes />
        </LockGate>
      </RoomProvider>
    </BrowserRouter>
  );
}
