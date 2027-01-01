import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { getRoomCapabilities } from "@/features/room/messageLifecycle";
import { useRoom } from "@/features/room/useRoom";
import { ClosedPage } from "@/pages/ClosedPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { PairHostPage } from "@/pages/PairHostPage";
import { RoomPage } from "@/pages/RoomPage";

/** The pages behind each address. The decoy brings its own way into a room. */
export function PageRoutes({ entrance, join }: { entrance: ReactNode; join: ReactNode }) {
  const { connectionState, restoringSession } = useRoom();
  const { inRoom } = getRoomCapabilities(connectionState, false);
  // Nothing may say that an open chat was erased, neither after going back to the
  // closed page nor while a saved session is still being looked up.
  const closed = inRoom ? <Navigate to="/room" replace /> : restoringSession ? null : <ClosedPage />;

  return (
    <Routes>
      <Route path="/" element={entrance} />
      <Route path="/pair/host" element={<PairHostPage />} />
      <Route path="/pair/join" element={join} />
      <Route path="/waiting" element={<Navigate to="/room" replace />} />
      <Route path="/room" element={<RoomPage />} />
      <Route path="/closed" element={closed} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
