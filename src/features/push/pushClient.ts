import { isIosDevice } from "@/lib/platform";

export type PushSubscriptionJSON = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function subscriptionToJSON(sub: PushSubscription): PushSubscriptionJSON {
  const json = sub.toJSON();
  return {
    endpoint: json.endpoint!,
    keys: {
      p256dh: json.keys!.p256dh!,
      auth: json.keys!.auth!,
    },
  };
}

function keyBuffersEqual(
  a: ArrayBuffer | ArrayBufferView | null | undefined,
  b: Uint8Array,
): boolean {
  if (!a) return false;
  const buf =
    a instanceof ArrayBuffer
      ? new Uint8Array(a)
      : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  if (buf.length !== b.length) return false;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== b[i]) return false;
  }
  return true;
}

export async function getVapidPublicKey(): Promise<string> {
  const res = await fetch("/api/vapid-public-key");
  if (!res.ok) throw new Error("Failed to fetch VAPID key");
  const data = (await res.json()) as { publicKey: string };
  return data.publicKey;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  return registration;
}

async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  if (!navigator.serviceWorker.controller) {
    return registerServiceWorker();
  }
  return navigator.serviceWorker.ready;
}

/**
 * iOS ではユーザージェスチャー中に呼ぶ必要がある。
 * PBKDF2 など重い処理の前に実行すること。
 */
export async function primePushPermission(): Promise<NotificationPermission | null> {
  if (!("Notification" in window)) return null;
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

/** Asks for permission and returns why pushes cannot be turned on, or null. */
export async function requestPushPermission(): Promise<string | null> {
  const env = getPushEnvironment();
  if (env.isIosBrowser) {
    return "iPhone では共有メニュー →「ホーム画面に追加」から開くと通知を有効にできます";
  }
  if (!env.supported) return "このブラウザはプッシュ通知に対応していません";

  const permission = await primePushPermission();
  if (permission === "granted") return null;
  return permission === "denied"
    ? "通知がブロックされています。端末の設定から wisp の通知を許可してください"
    : "通知の許可がキャンセルされました";
}

export async function subscribeToPush(): Promise<PushSubscriptionJSON | null> {
  if (!("PushManager" in window)) return null;

  if (!("Notification" in window) || Notification.permission !== "granted") {
    return null;
  }

  const registration = await getServiceWorkerRegistration();
  if (!registration) return null;

  const publicKey = await getVapidPublicKey();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey as BufferSource,
  });

  return subscriptionToJSON(subscription);
}

export async function getExistingPushSubscription(): Promise<PushSubscriptionJSON | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  try {
    const registration = await getServiceWorkerRegistration();
    if (!registration) return null;
    const sub = await registration.pushManager.getSubscription();
    return sub ? subscriptionToJSON(sub) : null;
  } catch {
    return null;
  }
}

/** 現在の VAPID 公開鍵と一致する購読を返す。不一致なら再購読する。 */
export async function ensurePushSubscription(): Promise<PushSubscriptionJSON | null> {
  if (!("PushManager" in window)) return null;

  try {
    const registration = await getServiceWorkerRegistration();
    if (!registration) return null;

    const publicKey = await getVapidPublicKey();
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    const existing = await registration.pushManager.getSubscription();

    if (existing) {
      const existingKey = existing.options?.applicationServerKey;
      // iOS often omits applicationServerKey. Treating that as a mismatch
      // unsubscribes a working push subscription outside a user gesture, and
      // the replacement subscribe then fails. Keep it unless the key is
      // present and actually different.
      if (!existingKey || keyBuffersEqual(existingKey, applicationServerKey)) {
        return subscriptionToJSON(existing);
      }
      await existing.unsubscribe();
    }

    if (!("Notification" in window) || Notification.permission !== "granted") {
      return null;
    }

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    });
    return subscriptionToJSON(subscription);
  } catch {
    return null;
  }
}

export type PushEnvironment = {
  supported: boolean;
  isIosBrowser: boolean;
  permission: NotificationPermission | "unsupported";
};

export function getPushEnvironment(): PushEnvironment {
  if (typeof window === "undefined") {
    return { supported: false, isIosBrowser: false, permission: "unsupported" };
  }
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const supported =
    "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  const permission: NotificationPermission | "unsupported" = supported
    ? Notification.permission
    : "unsupported";
  return {
    supported,
    isIosBrowser: isIosDevice() && !isStandalone,
    permission,
  };
}

export async function unsubscribeFromPush(): Promise<void> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const registration = await getServiceWorkerRegistration();
    const sub = await registration?.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch {
    /* ignore unsubscribe errors */
  }
}

/** Push 取得を試みる。失敗しても null を返し、呼び出し元は続行できる。 */
export async function tryRegisterPush(): Promise<PushSubscriptionJSON | null> {
  try {
    await primePushPermission();
    return await ensurePushSubscription();
  } catch {
    return null;
  }
}
