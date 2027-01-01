import { useState } from "react";
import { BrowserRouter, useLocation } from "react-router-dom";
import { RoomProvider } from "@/features/room/useRoom";
import { isRealPathKept, pathToRestore } from "@/features/decoy/realPath";
import { LockGate } from "@/features/lock/LockGate";
import { useAppLock } from "@/features/lock/AppLockContext";
import { DecoyRoomPage } from "@/pages/DecoyRoomPage";
import { EntrancePage } from "@/pages/EntrancePage";
import { PairJoinPage } from "@/pages/PairJoinPage";
import { PageRoutes } from "./PageRoutes";

function AppRoutes() {
  const { pathname } = useLocation();
  const { unlocked, decoyMode } = useAppLock();
  // Real pages stay mounted behind the lock screen and come back as they were.
  // So does the decoy, until the real PIN is entered.
  const [decoyShown, setDecoyShown] = useState(decoyMode);
  if (unlocked && decoyShown !== decoyMode) setDecoyShown(decoyMode);

  if (unlocked ? decoyMode : decoyShown) return <DecoyRoomPage />;
  // The address is still the decoy's. RoomProvider restores it on unlock.
  if (unlocked ? pathToRestore(pathname) !== null : isRealPathKept()) return null;
  return <PageRoutes entrance={<EntrancePage />} join={<PairJoinPage />} />;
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
