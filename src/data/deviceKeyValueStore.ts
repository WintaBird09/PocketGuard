import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { KeyValueStore } from './activeDatabase';

const webStore: KeyValueStore = {
  get: async (key) => {
    if (typeof localStorage === 'undefined') throw new Error('Browser storage is unavailable.');
    return localStorage.getItem(key);
  },
  set: async (key, value) => {
    if (typeof localStorage === 'undefined') throw new Error('Browser storage is unavailable.');
    localStorage.setItem(key, value);
  },
  remove: async (key) => {
    if (typeof localStorage === 'undefined') throw new Error('Browser storage is unavailable.');
    localStorage.removeItem(key);
  },
};

export const deviceKeyValueStore: KeyValueStore =
  Platform.OS === 'web'
    ? webStore
    : {
        get: (key) => SecureStore.getItemAsync(key),
        set: (key, value) => SecureStore.setItemAsync(key, value),
        remove: (key) => SecureStore.deleteItemAsync(key),
      };
