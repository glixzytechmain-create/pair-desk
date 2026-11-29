import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { UserProfile } from './types';

export const firebaseConfig = {
  apiKey: "AIzaSyCcnJyUGv6p1uiQgEhU6gfu1t873Ik9XYE",
  authDomain: "studio-3231133441-fbfaf.firebaseapp.com",
  projectId: "studio-3231133441-fbfaf",
  storageBucket: "studio-3231133441-fbfaf.firebasestorage.app",
  messagingSenderId: "65393488776",
  appId: "1:65393488776:web:5c3fe6ca8dc1634bc8403d"
};

// Initialize Firebase
export const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
export const db = getFirestore(app);
export const auth = getAuth(app);

/**
 * STRICT PRIVACY & ZERO-CONVERSATION STORAGE GUARANTEE:
 * We ONLY store User Account info and Knowledge Base configurations in Firestore.
 * We NEVER store, log, or persist customer conversations or message contents to Firestore.
 */

export async function saveProfileToFirestore(userId: string, profile: Partial<UserProfile>) {
  try {
    const docRef = doc(db, 'users', userId);
    await setDoc(docRef, {
      ...profile,
      updatedAt: new Date().toISOString()
    }, { merge: true });
    console.log(`[Firebase] Successfully synced knowledge base to Firestore for user: ${userId}`);
    return true;
  } catch (err) {
    console.warn('[Firebase] Warning syncing to Firestore (offline fallback used):', err);
    return false;
  }
}

export async function loadProfileFromFirestore(userId: string): Promise<Partial<UserProfile> | null> {
  try {
    const docRef = doc(db, 'users', userId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      console.log(`[Firebase] Loaded knowledge base from Firestore for user: ${userId}`);
      return snap.data() as Partial<UserProfile>;
    }
  } catch (err) {
    console.warn('[Firebase] Warning loading from Firestore:', err);
  }
  return null;
}
