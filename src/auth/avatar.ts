import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

// The picture is kept on this device, one file per account, so it never inflates the sign-in token.
function avatarFile(userId: string): File {
  return new File(Paths.document, `avatar-${userId}.jpg`);
}

function browserAvatarKey(userId: string): string {
  return `pocket-guard.avatar.${userId}`;
}

function browserStorage(): Storage {
  if (typeof localStorage === 'undefined') throw new Error('Browser storage is unavailable.');
  return localStorage;
}

export function getAvatarUri(userId: string | null | undefined): string | null {
  if (!userId) return null;
  if (Platform.OS === 'web') return browserStorage().getItem(browserAvatarKey(userId));
  const file = avatarFile(userId);
  return file.exists ? file.uri : null;
}

export function saveAvatar(userId: string, pickedUri: string): string {
  if (Platform.OS === 'web') {
    if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(pickedUri)) {
      throw new Error('Choose a JPG, PNG, or WebP photo to save it in your browser.');
    }
    browserStorage().setItem(browserAvatarKey(userId), pickedUri);
    return pickedUri;
  }
  const target = avatarFile(userId);
  if (target.exists) target.delete();
  new File(pickedUri).copy(target);
  return target.uri;
}

export function removeAvatar(userId: string): void {
  if (Platform.OS === 'web') {
    browserStorage().removeItem(browserAvatarKey(userId));
    return;
  }
  const file = avatarFile(userId);
  if (file.exists) file.delete();
}
