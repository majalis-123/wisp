import { useEffect, useLayoutEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { PageRoutes } from "@/app/PageRoutes";
import { loadDecoyRoom } from "@/features/decoy/decoyStorage";
import { isRealPathKept, keepRealPath } from "@/features/decoy/realPath";
import { pretendRequest, useDecoyRoom } from "@/features/decoy/useDecoyRoom";
import { useDecoyLock } from "@/features/decoy/useDecoyLock";
import { AppLockContext } from "@/features/lock/AppLockContext";
import { primePushPermission } from "@/features/push/pushClient";
import { RoomContext } from "@/features/room/useRoom";
import { EntranceView } from "@/pages/EntrancePage";
import { JoinView, joinFailureMessage } from "@/pages/PairJoinPage";

/** About as long as the real app takes to derive keys and ask the server. */
const ENTER_DELAY_MS = 900;

/** Where the decoy starts, or null to stay on the page that was reloaded. */
function startingPath(): string | null {
  if (loadDecoyRoom().inRoom) return "/room";
  return isRealPathKept() ? null : "/";
}

/**
 * What the alternate PIN opens: the real pages and addresses on top of a made-up
 * room, so that they cannot drift apart.
 */
export function DecoyRoomPage() {
  const room = useDecoyRoom();
  const lock = useDecoyLock();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [start, setStart] = useState(startingPath);

  // Before any effect below can change the address.
  useLayoutEffect(() => keepRealPath(pathname + search), [pathname, search]);

  useEffect(() => {
    if (pathname === start) setStart(null);
  }, [pathname, start]);

  const open = async () => {
    await primePushPermission();
    await pretendRequest(ENTER_DELAY_MS);
    await room.enterRoom();
    return null;
  };

  const join = async () => {
    await primePushPermission();
    const failure = await pretendRequest(ENTER_DELAY_MS).then(
      () => new Error("Unauthorized"),
      (err: unknown) => err,
    );
    throw new Error(joinFailureMessage(failure));
  };

  return (
    <AppLockContext.Provider value={lock}>
      <RoomContext.Provider value={room}>
        {start !== null && start !== pathname ? (
          <Navigate to={start} replace />
        ) : (
          <PageRoutes
            entrance={<EntranceView open={open} onJoin={() => navigate("/pair/join")} />}
            join={
              <JoinView
                initialToken={new URLSearchParams(search).get("token") ?? ""}
                join={join}
                onBack={() => navigate("/", { replace: true })}
              />
            }
          />
        )}
      </RoomContext.Provider>
    </AppLockContext.Provider>
  );
}
