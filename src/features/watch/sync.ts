export type PlayerCommand = { func: string; args: unknown[] };

const JUMP_SECONDS = 1.4;

/** Commands that bring the embedded player to the shared position. */
export function syncCommands(
  session: { videoId: string; playing: boolean; time: number },
  hasPlayed: boolean,
): PlayerCommand[] {
  if (session.playing) {
    return [
      { func: "seekTo", args: [session.time, true] },
      { func: "playVideo", args: [] },
    ];
  }
  // seekTo makes a player that has never played start loading, and pausing it
  // there leaves a black frame without a play button. Cueing keeps both.
  if (!hasPlayed) {
    return [{ func: "cueVideoById", args: [session.videoId, session.time] }];
  }
  return [
    { func: "seekTo", args: [session.time, true] },
    { func: "pauseVideo", args: [] },
  ];
}

/**
 * Whether the player's position jumped, as opposed to playing on or stalling.
 * Jumps that land where we just sent the player ourselves do not count.
 */
export function isUserSeek(
  previousTime: number,
  time: number,
  playedSeconds: number,
  ownSeekTargets: number[],
): boolean {
  const moved = time - previousTime;
  if (moved > -JUMP_SECONDS && moved < playedSeconds + JUMP_SECONDS) return false;
  return !ownSeekTargets.some((target) => Math.abs(time - target) < JUMP_SECONDS);
}

/**
 * Whether what the local player reports is a user action to send to the peer.
 * Merely lagging behind (buffering, joining late) is not: sharing that would
 * pull the peer back.
 */
export function shouldShareReport(
  report: { playing: boolean; time: number },
  session: { playing: boolean; time: number },
  userSeeked: boolean,
): boolean {
  if (report.playing !== session.playing) return true;
  return userSeeked && Math.abs(report.time - session.time) > JUMP_SECONDS;
}
