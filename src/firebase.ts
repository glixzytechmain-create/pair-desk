import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { UserProfile } from './types';

export const firebaseConfig = {
  apiKey: "AIzaSyD3SDTILkQ9LgsCVD3FYPoByGGmpZ1zmDU",
  authDomain: "studio-8863994191-eaf6e.firebaseapp.com",
  projectId: "studio-8863994191-eaf6e",
  storageBucket: "studio-8863994191-eaf6e.firebasestorage.app",
  messagingSenderId: "887666711124",
  appId: "1:887666711124:web:655af172fad2430c97ebc1"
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
