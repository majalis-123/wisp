import {
  KEY_NAMESPACE,
  MAX_SECRET_LENGTH,
  MIN_SECRET_LENGTH,
} from "@/types/protocol";

const WEAK_SECRETS = new Set([
  "12345678",
  "password",
  "パスワード",
  "secretroom",
  "secretroom1",
  "abcdefgh",
  "11111111",
  "00000000",
  "qwertyui",
  "testtest",
  "テストテスト",
]);

export function normalizeSecret(input: string): string {
  let s = input.trim();
  s = s.normalize("NFKC");
  s = s.replace(/\s+/g, " ");
  s = s.toLowerCase();
  return `${s}|${KEY_NAMESPACE}`;
}

export function validateSecret(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return "秘密の言葉を入力してください";
  if (trimmed.includes("\n")) return "改行は使用できません";

  const normalized = trimmed.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
  if (normalized.length < MIN_SECRET_LENGTH) {
    return "秘密の言葉は8文字以上で入力してください";
  }
  if (normalized.length > MAX_SECRET_LENGTH) {
    return `秘密の言葉は${MAX_SECRET_LENGTH}文字以内で入力してください`;
  }
  if (WEAK_SECRETS.has(normalized)) {
    return "もう少し長く、推測されにくい言葉を使ってください";
  }
  return null;
}
